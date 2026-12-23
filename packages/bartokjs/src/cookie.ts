import { encode, type CookieAttributes as EsCookieAttributes } from "es-cookie";
import { chain } from "./http.ts";
import type { BartokRequest } from "./request.ts";

/** Attributes that control how a cookie is stored and transmitted. */
export interface CookieAttributes {
	/** The domain the cookie is visible to. */
	domain?: string;

	/**
	 * The expiration date of the cookie, either as a `Date` or as Unix time
	 * in milliseconds. Cannot be used together with {@link maxAge}.
	 */
	expires?: Date | number;

	/**
	 * Number of seconds until the cookie expires. A zero or negative value
	 * expires the cookie immediately. Cannot be used together with
	 * {@link expires}.
	 */
	maxAge?: number;

	/**
	 * Whether the cookie is inaccessible to client-side JavaScript via
	 * `document.cookie`.
	 * @default true
	 */
	httpOnly?: boolean;

	/**
	 * Whether the cookie is a partitioned cookie.
	 * See Cookies Having Independent Partitioned State (CHIPS) for details.
	 * @default false
	 */
	partitioned?: boolean;

	/**
	 * The path the cookie is visible to.
	 * @default "/"
	 */
	path?: string;

	/**
	 * Whether the cookie is only sent over HTTPS. Must be `true` when
	 * `sameSite` is `"none"`.
	 * @default true
	 */
	secure?: boolean;

	/**
	 * Controls when the cookie is sent with cross-site requests.
	 * @default "lax"
	 */
	sameSite?: "strict" | "lax" | "none";
}

interface Change {
	value: string;
	attributes: CookieAttributes;
}

const NO_CHANGES: string[] = [];

/**
 * A cookie jar that lazily parses an incoming `Cookie` header and tracks
 * mutations. Call {@link serialize} to produce `Set-Cookie` header values
 * for every change made via {@link set} or {@link delete}.
 */
export class Cookie {
	#request: Pick<BartokRequest, "headers">;
	#jar: Map<string, string> | undefined;
	#changes: Map<string, Change> | undefined;
	#defaults: Omit<CookieAttributes, "expires" | "maxAge">;

	/**
	 * Creates a new cookie jar.
	 *
	 * @param request - The request whose `Cookie` header the jar reads.
	 *   Parsing is deferred until the first call to {@link get}.
	 * @param defaultAttributes - Default attributes applied to every cookie
	 *   set through this jar. Individual {@link set} calls can override them.
	 *   Secure defaults are used for any attribute that is not specified:
	 *   `path: "/"`, `sameSite: "lax"`, `secure: true`,
	 *   `httpOnly: true`, `partitioned: false`.
	 * @throws {TypeError} If the defaults have `sameSite: "none"` with
	 *   `secure: false`, or a `path` or a `domain` with a `;` or a control
	 *   character.
	 */
	constructor(
		request: Pick<BartokRequest, "headers">,
		defaultAttributes?: CookieAttributes,
	) {
		this.#request = request;
		this.#defaults = {
			domain: defaultAttributes?.domain,
			httpOnly: defaultAttributes?.httpOnly ?? true,
			secure: defaultAttributes?.secure ?? true,
			path: defaultAttributes?.path ?? "/",
			sameSite: defaultAttributes?.sameSite ?? "lax",
			partitioned: defaultAttributes?.partitioned ?? false,
		};

		validateSameSiteSecure(this.#defaults);
		validateScope(this.#defaults);
	}

	/** Lazily parsed cookie jar. */
	get #parsed(): Map<string, string> {
		return (this.#jar ??= parseCookieHeader(
			this.#request.headers.get("cookie"),
		));
	}

	/**
	 * Returns the value of the cookie with the given name, or `null` if it
	 * does not exist. Pending changes from {@link set} and {@link delete}
	 * take precedence over the original jar.
	 */
	get(name: string): string | null {
		const change = this.#changes?.get(name);
		if (change) {
			return isDeletion(change.attributes) ? null : change.value;
		}
		return this.#parsed.get(name) ?? null;
	}

	/**
	 * Returns every cookie visible to this jar as a plain object. Pending
	 * changes from {@link set} take precedence over the original jar, and
	 * cookies marked for deletion via {@link delete} are omitted.
	 */
	getAll(): Record<string, string> {
		// Made from entries, and not by assigning: a cookie can be named
		// `__proto__`, and assigning to that sets no property.
		if (!this.#changes) return Object.fromEntries(this.#parsed);

		const all = new Map(this.#parsed);
		for (const [name, change] of this.#changes) {
			if (isDeletion(change.attributes)) {
				all.delete(name);
			} else {
				all.set(name, change.value);
			}
		}
		return Object.fromEntries(all);
	}

	/**
	 * Sets a cookie, or deletes it if `value` is `null`. The change is
	 * recorded and will be included in the output of {@link serialize}.
	 * Passing `null` is equivalent to calling {@link delete}.
	 *
	 * An attribute that is left out, or given as `undefined`, keeps the
	 * jar's default.
	 *
	 * A cookie that is set with a `maxAge` of zero or less, or with an
	 * `expires` in the past, is treated as deleted. From then on,
	 * {@link get} returns `null` for it.
	 *
	 * @throws {TypeError} If both `expires` and `maxAge` are specified, if
	 *   `maxAge` is not an integer or `expires` is not a valid date, if
	 *   `sameSite` is `"none"` with `secure: false`, if `path` or `domain`
	 *   has a `;` or a control character, or if the cookie name prefix
	 *   conflicts with the resolved attributes.
	 */
	set(name: string, value: string | null, attributes?: CookieAttributes): void {
		if (attributes?.expires != null && attributes.maxAge != null) {
			throw new TypeError("Cannot set both 'expires' and 'maxAge'");
		}
		// A browser takes a `Max-Age` that is not digits, and an `Expires`
		// that is no date, for none: the cookie would stay until the browser
		// is closed, whatever was meant.
		if (attributes?.maxAge != null && !Number.isInteger(attributes.maxAge)) {
			throw new TypeError(
				`The maxAge of a cookie has to be a whole number of seconds, not ${attributes.maxAge}`,
			);
		}
		if (
			attributes?.expires != null &&
			Number.isNaN(new Date(attributes.expires).getTime())
		) {
			throw new TypeError("The expires of a cookie has to be a date");
		}

		// One by one, and not by spreading: an attribute that is given as
		// `undefined` is one that is not given, and the default stays. What
		// builds its attributes from options that may be missing would
		// otherwise take `Secure` and `HttpOnly` off without saying so.
		const defaults = this.#defaults;
		const merged: CookieAttributes = {
			domain: attributes?.domain ?? defaults.domain,
			expires: attributes?.expires,
			maxAge: attributes?.maxAge,
			httpOnly: attributes?.httpOnly ?? defaults.httpOnly,
			partitioned: attributes?.partitioned ?? defaults.partitioned,
			path: attributes?.path ?? defaults.path,
			secure: attributes?.secure ?? defaults.secure,
			sameSite: attributes?.sameSite ?? defaults.sameSite,
		};

		if (value === null) {
			merged.maxAge = 0;
			value = "";
		}

		validateSameSiteSecure(merged);
		validateScope(merged);
		enforcePrefix(name, merged, attributes);

		(this.#changes ??= new Map()).set(name, { value, attributes: merged });
	}

	/**
	 * Marks a cookie for deletion. The cookie will be serialized with
	 * `Max-Age=0` so the client removes it. If the cookie was set with a
	 * specific `domain` or `path`, those must be provided here for the
	 * browser to match and remove the correct cookie.
	 */
	delete(
		name: string,
		attributes?: Pick<CookieAttributes, "domain" | "path">,
	): void {
		this.set(name, null, attributes);
	}

	/**
	 * Returns an array of `Set-Cookie` header values, one for every
	 * cookie name that was set or deleted on this jar. If the same name
	 * is mutated more than once, only the most recent change is emitted.
	 */
	serialize(): string[] {
		if (!this.#changes) return NO_CHANGES;

		const headers: string[] = [];
		for (const [name, change] of this.#changes) {
			headers.push(serializeSetCookie(name, change.value, change.attributes));
		}

		return headers;
	}
}

/**
 * Parses a `Cookie` header string into a map of name-value pairs.
 *
 * Pairs are separated by `;`, with or without spaces around it. Browsers
 * write `; `, and other clients do not always. Quotes around a value are
 * removed. Percent-encoded names and values are decoded, and invalid
 * percent-encoding is kept as it was sent.
 */
function parseCookieHeader(cookie: string | null): Map<string, string> {
	const map = new Map<string, string>();
	if (!cookie) return map;

	for (const pair of cookie.split(";")) {
		const equals = pair.indexOf("=");
		const name = (equals === -1 ? pair : pair.slice(0, equals)).trim();
		// Nothing between two `;`, or after the last one.
		if (equals === -1 && name === "") continue;

		let value = equals === -1 ? "" : pair.slice(equals + 1).trim();
		if (value.length > 1 && value.startsWith('"') && value.endsWith('"')) {
			value = value.slice(1, -1);
		}
		map.set(decode(name), decode(value));
	}

	return map;
}

function decode(text: string): string {
	if (!text.includes("%")) return text;
	// Each run of encoded bytes by itself, so that one that is not UTF-8
	// does not take the rest with it.
	return text.replace(/(?:%[\dA-F]{2})+/gi, (run) => {
		try {
			return decodeURIComponent(run);
		} catch {
			return run;
		}
	});
}

// Whether the attributes of a change are those of a cookie that the browser
// drops when it gets them.
function isDeletion(attributes: CookieAttributes): boolean {
	if (attributes.maxAge != null) return attributes.maxAge <= 0;
	return (
		attributes.expires != null &&
		new Date(attributes.expires).getTime() <= Date.now()
	);
}

/**
 * Serializes a single cookie into a `Set-Cookie` header value. The
 * encoding of the name/value and the standard attributes are delegated
 * to `es-cookie`. `maxAge` and `httpOnly` are appended here because
 * `es-cookie` (a browser-side library) does not model them.
 */
function serializeSetCookie(
	name: string,
	value: string,
	attributes: CookieAttributes,
): string {
	// es-cookie treats numeric `expires` as days; we use ms-since-epoch,
	// so promote to a Date here and let es-cookie just stringify it.
	const expires =
		typeof attributes.expires === "number"
			? new Date(attributes.expires)
			: attributes.expires;

	const esAttrs = {
		domain: attributes.domain,
		path: attributes.path,
		expires,
		secure: !!attributes.secure || attributes.sameSite === "none",
		partitioned: !!attributes.partitioned,
		sameSite: attributes.sameSite,
	} as EsCookieAttributes;

	let header = encode(name, value, esAttrs);

	if (attributes.maxAge != null) header += `; Max-Age=${attributes.maxAge}`;
	if (attributes.httpOnly) header += "; HttpOnly";

	return header;
}

/**
 * Throws if `sameSite` is `"none"` while `secure` is explicitly `false`.
 */
function validateSameSiteSecure(attrs: CookieAttributes): void {
	if (attrs.sameSite === "none" && attrs.secure === false) {
		throw new TypeError(
			"Cookies with SameSite=None must have the Secure attribute",
		);
	}
}

/**
 * Throws if `path` or `domain` has a `;` or a control character. Both are
 * written into the header unescaped. A `;` would end the attribute and
 * start another one (`/app; Domain=evil.example`), and a line break would
 * start another header. A request's path can contain a `;`, so a cookie
 * path that is taken from the current request's path can bring one in.
 */
function validateScope(attrs: CookieAttributes): void {
	for (const key of ["path", "domain"] as const) {
		const value = attrs[key];
		if (value === undefined) continue;

		for (let i = 0; i < value.length; i++) {
			const code = value.charCodeAt(i);
			// `;`, the C0 controls and DEL.
			if (code === 0x3b || code < 0x20 || code === 0x7f) {
				throw new TypeError(
					`The ${key} of a cookie cannot have a ";" or a control character`,
				);
			}
		}
	}
}

/**
 * Enforces cookie name prefix constraints on the merged attributes.
 * If a required attribute was not explicitly provided in `overrides`,
 * it is silently corrected on `attrs`. If the caller explicitly passed
 * a conflicting value, a {@link TypeError} is thrown.
 *
 * - `__Secure-`: requires `secure: true`.
 * - `__Host-`: requires `secure: true`, `path: "/"`, and no `domain`.
 * - `__Http-`: requires `secure: true` and `httpOnly: true`.
 * - `__Host-Http-`: combines `__Host-` and `__Http-` constraints.
 */
function enforcePrefix(
	name: string,
	attrs: CookieAttributes,
	overrides?: CookieAttributes,
): void {
	function require(
		prefix: string,
		key: keyof CookieAttributes,
		required: CookieAttributes[keyof CookieAttributes],
	): void {
		if (attrs[key] === required) return;
		if (overrides?.[key] !== undefined) {
			throw new TypeError(
				`${prefix} cookies require ${key} to be ${JSON.stringify(required)}`,
			);
		}
		(attrs as Record<string, unknown>)[key] = required;
	}

	function forbid(prefix: string, key: keyof CookieAttributes): void {
		if (!attrs[key]) return;
		if (overrides?.[key] !== undefined) {
			throw new TypeError(
				`${prefix} cookies must not have the ${key} attribute`,
			);
		}
		delete attrs[key];
	}

	// A browser tells a prefix whatever the case of its letters, so that
	// `__host-x` is held to what `__Host-x` is.
	name = name.toLowerCase();

	// __Host-Http- must be checked before __Host- and __Http-
	if (name.startsWith("__host-http-")) {
		require("__Host-Http-", "secure", true);
		require("__Host-Http-", "httpOnly", true);
		require("__Host-Http-", "path", "/");
		forbid("__Host-Http-", "domain");
	} else if (name.startsWith("__host-")) {
		require("__Host-", "secure", true);
		require("__Host-", "path", "/");
		forbid("__Host-", "domain");
	} else if (name.startsWith("__http-")) {
		require("__Http-", "secure", true);
		require("__Http-", "httpOnly", true);
	} else if (name.startsWith("__secure-")) {
		require("__Secure-", "secure", true);
	}
}

/**
 * Adds `ctx.cookie`, a {@link Cookie} jar for the request, to the routes
 * after it. Sends the cookies that were set or deleted on the jar as the
 * response's `Set-Cookie` headers.
 *
 * ```ts
 * const app = bartok()
 * 	.use(cookie())
 * 	.get("/", (ctx) => {
 * 		const visits = Number(ctx.cookie.get("visits") ?? 0) + 1;
 * 		ctx.cookie.set("visits", String(visits), { maxAge: 86400 });
 * 		return text(`Visit ${visits}`);
 * 	});
 * ```
 *
 * A jar lasts for one run of the hooks. When a route returns `NO_MATCH` or
 * a rewrite, the cookies that it had set are dropped, and the route that
 * the request continues with gets its own jar.
 *
 * @param defaultAttributes - Default attributes for every cookie set
 *   through the jar. See the constructor of {@link Cookie}.
 * @throws {TypeError} If the defaults have `sameSite: "none"` with
 *   `secure: false`, or a `path` or a `domain` with a `;` or a control
 *   character.
 */
export function cookie(defaultAttributes?: CookieAttributes) {
	// For the errors, now and not on the first request.
	validateSameSiteSecure(defaultAttributes ?? {});
	validateScope(defaultAttributes ?? {});

	return chain()
		.derive("cookie", (ctx) => new Cookie(ctx.request, defaultAttributes))
		.afterSerialization((response, ctx) => {
			const serialized = ctx.cookie.serialize();
			if (serialized.length === 0) return;

			try {
				for (const header of serialized) {
					response.headers.append("set-cookie", header);
				}
				return;
			} catch (error) {
				// The headers of some Fetch responses cannot be changed (a
				// redirect, what `fetch()` gave): the first `append` throws.
				// A copy's can.
				if (!(response instanceof Response)) throw error;
			}

			const copy = new Response(response.body, response);
			for (const header of serialized) {
				copy.headers.append("set-cookie", header);
			}
			return copy;
		});
}
