// What a function of the server that the browser calls is to both sides:
// where it is, what the server answers with, and the browser's half of a
// call. Nothing here knows of a renderer, of Bartok or of the DOM.
import { parse, stringify } from "devalue";
import type { FormIssue } from "./form.ts";
import { MARKUP_REVIVERS } from "./markup.ts";
import type {
	BeforeLoadContext,
	ClientLoadContext,
	LoadContext,
} from "./client.ts";
import type { ServerBeforeLoadContext, ServerLoadContext } from "./pages.ts";
import type { RequestContext } from "./renderer.ts";
import { showThrown, type Thrown } from "./thrown.ts";

/** Prefix of every server function's path. */
export const CALL_PREFIX = "/_app/fn";

/**
 * Returns the path of a server function: `/_app/fn`, then the function's ID.
 *
 * The path does not say where the function is in the app, so a function
 * that is moved keeps its URL as long as it keeps its ID. It does not say
 * the build either: a tab of an earlier build calls the same function.
 */
export function callPath(id: string): string {
	return `${CALL_PREFIX}/${id}`;
}

/**
 * Query parameter that carries the path parameters of the page that a server
 * function is called for, as a JSON object. Only the parameters that the
 * function's folder has are sent.
 */
export const CALL_PARAMS = "_params";

/** Returns the parameters of a path pattern, in the order that it has them. */
export function paramsIn(pattern: string): { name: string; rest: boolean }[] {
	return [...pattern.matchAll(/\{(\+?)([^}]+)\}/g)].map((match) => ({
		name: match[2]!,
		rest: match[1] !== "",
	}));
}

/**
 * Returns the parameters that a call sends, serialized: those that `prefix`
 * has, or the empty string when it has none.
 *
 * @throws {Error} If `prefix` has a parameter that the page does not have.
 */
export function callParams(
	prefix: string,
	params: Readonly<Record<string, string>>,
): string {
	const names = paramsIn(prefix);
	if (names.length === 0) return "";

	return JSON.stringify(
		Object.fromEntries(
			names.map(({ name }) => {
				if (!Object.hasOwn(params, name)) {
					throw new Error(
						`A server function under ${prefix} was called for a page whose path has no \`${name}\` parameter`,
					);
				}

				return [name, params[name]];
			}),
		),
	);
}

/**
 * Query parameter that carries a query's argument. Its name begins with
 * an underscore, like every query parameter that the pages reserve, which
 * leaves the other names to the app.
 */
export const CALL_INPUT = "_input";

/**
 * The content type that the browser sends a call's value with. The value
 * is JSON, as devalue writes it, and is not sent as `application/json`:
 * a host that parses a JSON body before the app is asked (Google's
 * Functions Framework does) can refuse the JSON that devalue writes for a
 * few values, such as a bare number for `NaN`. A type that such a host
 * does not know reaches the app as it was sent. A form of another site
 * cannot send it, as it cannot send `application/json`.
 */
export const CALL_TYPE = "application/vnd.devalue+json";

/**
 * Returns a key for what a query is called with: the parameters that it
 * sends (`callParams()`), followed by its argument, as devalue serialized
 * it. The call's path ends with the key, so that the response can be a file
 * of a static file host, which ignores the query string. The key has 14
 * lowercase letters and digits, whatever the value, so it is a valid file
 * name anywhere.
 *
 * The key is not a secret, and does not protect anything. Two values with
 * the same key would get the same file, which a 64-bit hash makes
 * unlikely enough.
 */
export function callKey(text: string): string {
	// Two numbers of 32 bits, each stirred with every character in a way
	// of its own, and with each other at the end.
	let a = 0x811c9dc5;
	let b = 0x9e3779b9;
	for (let i = 0; i < text.length; i++) {
		const code = text.charCodeAt(i);
		a = Math.imul(a ^ code, 0x01000193);
		b = Math.imul(b ^ code, 0x5bd1e995);
		b ^= b >>> 13;
	}

	a = Math.imul(a ^ (b >>> 16), 0x85ebca6b);
	b = Math.imul(b ^ (a >>> 13), 0xc2b2ae35);
	a ^= b >>> 16;
	return (
		(a >>> 0).toString(36).padStart(7, "0") +
		(b >>> 0).toString(36).padStart(7, "0")
	);
}

/** Extension at the end of a query's path, after the key. */
export const QUERY_SUFFIX = ".json";

/** Result of a call to a server function. */
export type CallResult =
	| {
			ok: true;
			/** The function's return value. */
			data?: unknown;
	  }
	| {
			ok: false;
			status: number;
			/** Data that the function refused with, or a named error. */
			data?: unknown;
			/** Issues that the schema reported, if it rejected the argument. */
			issues?: readonly FormIssue[];
			/**
			 * Development only: the error that the function or a hook before
			 * it threw, which the browser shows over the page.
			 */
			thrown?: Thrown;
	  };

/**
 * The server's response to a call: the call's result, and the ID of the
 * build that responded. The build ID also distinguishes the response from
 * any other response that can arrive in its place (see `PagePayload`).
 */
export type CallPayload = CallResult & { pages: string };

/** Options of a call to a server function. */
export interface CallOptions {
	/**
	 * Keeps the browser on the page when the server redirects (as a layout
	 * does for a visitor who is no longer signed in). The call is rejected
	 * either way, and its error has the redirect's target (`redirect`).
	 */
	stay?: boolean;
	/** Aborts the request. The call is then rejected with the abort reason. */
	signal?: AbortSignal;
}

/**
 * Error that a call to a server function is rejected with when the
 * function did not return: the function refused, its schema rejected the
 * argument, a layout before it refused or redirected, or no response
 * arrived.
 */
export class ServerCallError extends Error {
	/** Status code of the response, or 0 when there was no response. */
	readonly status: number;
	/**
	 * Data that the function refused with (`refused(status, data)`), or the
	 * name and the details of a named error (`fail()`).
	 */
	readonly data: unknown;
	/** Issues that the schema reported for the function's argument. */
	readonly issues: readonly FormIssue[] | undefined;
	/** URL that the server redirected to. */
	readonly redirect: string | undefined;

	constructor(
		status: number,
		given: {
			data?: unknown;
			issues?: readonly FormIssue[] | undefined;
			redirect?: string;
			cause?: unknown;
		} = {},
	) {
		super(
			given.redirect !== undefined
				? `The server redirected a call to ${given.redirect}`
				: status === 0
					? "A call of the server was not answered"
					: `The server answered a call with ${status}`,
			given.cause === undefined ? undefined : { cause: given.cause },
		);
		this.name = "ServerCallError";
		this.status = status;
		this.data = given.data;
		this.issues = given.issues;
		this.redirect = given.redirect;
	}
}

// What a call takes: nothing where the function takes nothing.
type CallArgs<Input> = [undefined] extends [Input]
	? [input?: Input, options?: CallOptions]
	: [input: Input, options?: CallOptions];

/**
 * A server function that changes something, and that the browser calls.
 * `serverMutation()` returns one. In the browser, a call sends a request
 * to the server. On the server, it must not be called.
 *
 * `Input` is the call's argument (the schema's input), and `Data` is the
 * call's result (the function's return value).
 */
export interface ServerMutation<Input = undefined, Data = unknown> {
	(...args: CallArgs<Input>): Promise<Data>;
	/**
	 * Returns the same function, called for the page at `address` instead
	 * of the current page: `rename.at("/orgs/acme")({ name })`.
	 *
	 * A function whose module is under a folder with a parameter
	 * (`orgs/[org]`) takes the parameter from the page that it is called
	 * for. Without `at()`, it must be called from a page under that folder,
	 * and a call from any other page is rejected. `at()` names the page,
	 * and works from any page. The address must be the URL of a page under
	 * the function's folder, and can be relative to the current page
	 * (`"../other"`).
	 *
	 * The address's query string is sent with the call, for the hooks and
	 * the before-load functions that read one. A call without `at()` does
	 * not send the current page's query string.
	 */
	at(address: string): (...args: CallArgs<Input>) => Promise<Data>;
}

declare const QUERY: unique symbol;

/**
 * A server function that reads something, and that the browser calls.
 * `serverQuery()` returns one. It works like a `ServerMutation`, except
 * for the request, which is a GET, so that the response can be cached.
 *
 * Unlike a mutation, a query can be called on the server too, with a
 * request context (`run()`).
 */
export interface ServerQuery<Input = undefined, Data = unknown> {
	(...args: CallArgs<Input>): Promise<Data>;
	/**
	 * Returns the same function, called for the page at `address` (see
	 * `ServerMutation`). A query that is called with the address's query
	 * string has a URL of its own for each query string. Only the browser
	 * can call it.
	 */
	at(address: string): (...args: CallArgs<Input>) => Promise<Data>;
	/**
	 * Calls the query from code that runs on both sides: a component, with
	 * `search.run(useRequestContext(), { text })`, or a load function, with
	 * its own argument, `search.run(c, { text })`, as a `beforeLoad` does.
	 *
	 * On the server, `from` is the argument of a load function or of a
	 * before-load function, which has the context of the request that is
	 * being handled, or that context itself, from a hook or a renderer's
	 * `useRequestContext()`. The call is a request into the app itself, without the
	 * network (Bartok's `selfFetch()`), with the user's cookies. So the
	 * query's layouts guard it and its schema validates the argument, as for
	 * a call from the browser, and the promise resolves and rejects in the
	 * same way. The path parameters are those of the request that the
	 * context belongs to. A redirect rejects the call, and nothing follows
	 * it. `run()` throws on the server without a context.
	 *
	 * In the browser, with `undefined`, `run()` is the plain call, for the
	 * page that is shown. With the argument of a `load`, a `beforeLoad`, or a
	 * `clientLoad`, the call is for the page that the function loads, which during a
	 * navigation is not yet the page that is shown.
	 */
	run(
		from:
			| RequestContext
			| ServerLoadContext<any, any, any>
			| ServerBeforeLoadContext<any, any, any>
			| LoadContext<any, any, any>
			| BeforeLoadContext<any, any, any>
			| ClientLoadContext<any, any, any>
			| undefined,
		...args: CallArgs<Input>
	): Promise<Data>;
	readonly [QUERY]?: true;
}

/**
 * The current page, and the functions that the browser's calls to server
 * functions use.
 */
export interface Caller {
	/** Returns the current page's path parameters. */
	params(): Readonly<Record<string, string>>;
	/** Returns the current page's index in the routes, when a page is shown. */
	route(): number | undefined;
	/** Finds a path's page: its index in the routes, and its parameters. */
	find(
		path: string,
	): { route: number; params: Readonly<Record<string, string>> } | undefined;
	/** Returns the current page's URL, which a redirect is resolved against. */
	url(): string;
	/** Navigates the browser to the target of a call's redirect. */
	go(url: string): void;
	/** Function that sends the requests. By default, the global `fetch`. */
	fetch?: (url: string, init: RequestInit) => Promise<Response>;
}

/**
 * Name of the property of a load function's argument, in the browser, that
 * has the page that the function loads. A query that is given the argument
 * (`run(c, input)`) is called for that page.
 */
export const LOADS = "~loads";

/** The page that a load function of the browser loads. */
export interface LoadedPage {
	/** The page's index in the routes. */
	route: number | undefined;
	/** The page's path parameters. */
	params: Readonly<Record<string, string>>;
	/** The page's URL. */
	url: string;
}

let caller: Caller | undefined;

/**
 * Sets the `Caller` that the browser's calls to server functions use. The
 * browser entry sets it once its pages have started (`start()`).
 */
export function setCaller(next: Caller | undefined): void {
	caller = next;
}

// What a call of the browser is made with, once the pages have started.
function started(): Caller {
	if (!caller) {
		throw new Error(
			"A server function was called before `start()` ran in the browser",
		);
	}

	return caller;
}

/**
 * Sends a call's request, and returns the call's result from the response,
 * or throws what the call is rejected with.
 *
 * @param from What sends the request, the URL that a redirect is resolved
 * against, and where a redirect goes.
 * @param other Returns what the call is rejected with when the response is
 * not a server function's. By default, a `ServerCallError` with the
 * response's status code.
 */
export async function ask(
	from: Pick<Caller, "fetch" | "url" | "go">,
	url: string,
	init: RequestInit,
	options: CallOptions,
	other: (status: number) => Error = (status) => new ServerCallError(status),
): Promise<unknown> {
	if (options.signal) init.signal = options.signal;

	let status: number;
	let value: unknown;
	try {
		const response = await (from.fetch ?? fetch)(url, init);
		status = response.status;
		const text = await response.text();
		try {
			value = parse(text, MARKUP_REVIVERS);
		} catch {
			// Not the answer of a function: somebody else's.
		}
	} catch (error) {
		// Ended by who asked: that is what the call is rejected with.
		if (options.signal?.aborted) throw error;
		throw new ServerCallError(0, { cause: error });
	}

	// Told from anything else that may come by its mark, as the data of a
	// page is. Of which build it is does not matter here: the function has
	// run.
	if (
		typeof value !== "object" ||
		value === null ||
		typeof (value as { pages?: unknown }).pages !== "string"
	) {
		throw other(status);
	}

	const answer = value as
		| CallPayload
		| { redirect: string; status: number; ok?: undefined };
	if (answer.ok === true) return answer.data;
	if (answer.ok === false) {
		if (import.meta.env.DEV && answer.thrown) showThrown(answer.thrown);
		throw new ServerCallError(answer.status, {
			data: answer.data,
			issues: answer.issues,
		});
	}

	if (typeof answer.redirect !== "string") throw new ServerCallError(status);

	const to = new URL(answer.redirect, from.url()).href;
	if (!options.stay) from.go(to);
	throw new ServerCallError(answer.status, { redirect: to });
}

const SENT = { accept: "application/json", "content-type": CALL_TYPE };

// What a call says of the page that it is for, which is the one that is
// shown or the one at an address: its parameters, and the query string of
// that address.
function placeOf(
	from: Caller,
	prefix: string,
	under: readonly number[] | undefined,
	address: string | undefined,
): { params: string; search: string } {
	if (address === undefined) {
		// By the page and not by the names of its parameters: another
		// folder's `[org]` is not this one's.
		if (under && !under.includes(from.route() ?? -1)) {
			throw new Error(
				`A server function under ${prefix} was called from a page that is not under ${prefix}. It takes its parameters from the current page. To call it from another page, name the page that it is called for: \`fn.at("/…")(…)\``,
			);
		}

		return { params: callParams(prefix, from.params()), search: "" };
	}

	const here = from.url();
	const url = new URL(address, here);
	if (url.origin !== new URL(here).origin) {
		throw new Error(
			`A server function was called for ${url.href}, which is not a URL of this app`,
		);
	}

	const search = url.search.slice(1);
	// The server would take it for the function's own.
	const has = new URLSearchParams(search);
	for (const name of [CALL_PARAMS, CALL_INPUT]) {
		if (has.has(name)) {
			throw new Error(
				`A server function was called for a URL with \`${name}\` in its query string. That parameter is reserved for the call`,
			);
		}
	}

	// A function without a parameter above it is the same for every page:
	// the address says a query string alone.
	if (!under) return { params: "", search };

	const found = from.find(url.pathname);
	if (!found || !under.includes(found.route)) {
		throw new Error(
			`A server function under ${prefix} was called for ${url.pathname}, which is not a page under ${prefix}`,
		);
	}

	return { params: callParams(prefix, found.params), search };
}

// The query string of a call. The call's own parameters are first.
function queryOf(input: string, params: string, search: string): string {
	const parts = [
		input && `${CALL_INPUT}=${encodeURIComponent(input)}`,
		params && `${CALL_PARAMS}=${encodeURIComponent(params)}`,
		search,
	].filter(Boolean);
	return parts.length > 0 ? "?" + parts.join("&") : "";
}

/**
 * Creates the browser's half of a mutation. The routes plugin puts it in
 * place of `serverMutation()` in the browser's copy of a module.
 *
 * @param id The function's ID.
 * @param prefix Pattern of the path that the function's pages share. The
 * call sends the parameters that it has, of the current page or of the page
 * that `at()` names.
 * @param under Indexes in the routes of the pages that the function is
 * behind, which are the pages that it can be called for. Only given when
 * `prefix` has a parameter.
 */
export function mutation(
	id: string,
	prefix: string,
	under?: readonly number[],
): ServerMutation<any, any> {
	const calling =
		(address?: string) =>
		async (input?: unknown, options: CallOptions = {}) => {
			const from = started();
			// A page that the function is not for is said as it is.
			const { params, search } = placeOf(from, prefix, under, address);
			return ask(
				from,
				callPath(id) + queryOf("", params, search),
				input === undefined
					? { method: "POST", headers: { accept: "application/json" } }
					: { method: "POST", headers: SENT, body: stringify(input) },
				options,
			);
		};

	return Object.assign(calling(), {
		at: (address: string) => calling(address),
	});
}

/** Maximum length of a URL that a query sends a GET to. */
const LONGEST = 2000;

/**
 * Creates the browser's half of a query. The routes plugin puts it in
 * place of `serverQuery()` in the browser's copy of a module.
 *
 * The request is a GET, at a path that ends with a key of what the query is
 * called with (`callKey()`), with the same in the query string. So one
 * URL has one response, which a cache can store and a static file host
 * can serve as a file. When the URL would be longer than 2000 characters,
 * the call is posted to the same path.
 */
export function query(
	id: string,
	prefix: string,
	under?: readonly number[],
): ServerQuery<any, any> {
	const calling =
		(address?: string, page?: LoadedPage) =>
		async (input?: unknown, options: CallOptions = {}) => {
			const shown = started();
			// For the page that a load loads, where the call was given one:
			// the page that is shown is the one that a navigation leaves.
			const from: Caller = page
				? {
						...shown,
						route: () => page.route,
						params: () => page.params,
						url: () => page.url,
					}
				: shown;
			const { params, search } = placeOf(from, prefix, under, address);
			return ask(from, ...queryRequest(id, input, params, search), options);
		};

	const call = calling();
	return Object.assign(call, {
		at: (address: string) => calling(address),
		// There is no request context in a browser: what is given is a
		// load's argument, or nothing.
		run: (from: unknown, input?: unknown, options?: CallOptions) => {
			const page = (from as { [LOADS]?: LoadedPage } | undefined)?.[LOADS];
			return page
				? calling(undefined, page)(input, options)
				: call(input, options);
		},
	});
}

/**
 * Returns the request of a query's call: its URL, without an origin, and
 * what `fetch` is given with it.
 *
 * @param params The path parameters that the call sends, serialized, or the
 * empty string.
 * @param search The query string that the call sends beside its own
 * parameters, or the empty string.
 */
export function queryRequest(
	id: string,
	input: unknown,
	params: string,
	search: string,
): [url: string, init: RequestInit] {
	const text = input === undefined ? "" : stringify(input);
	const path = callPath(id) + "/" + callKey(params + text) + QUERY_SUFFIX;
	// What is asked without what the query is called with.
	const bare = path + queryOf("", params, search);
	if (text === "") {
		return [bare, { method: "GET", headers: { accept: "application/json" } }];
	}

	const url = path + queryOf(text, params, search);
	return url.length > LONGEST
		? [bare, { method: "POST", headers: SENT, body: text }]
		: [url, { method: "GET", headers: { accept: "application/json" } }];
}
