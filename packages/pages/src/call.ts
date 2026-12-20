// What a function of the server that the browser calls is to both sides:
// where it is, what the server answers with, and the browser's half of a
// call. Nothing here knows of a renderer, of Bartok or of the DOM.
import { parse, stringify } from "devalue";
import type { FormIssue } from "./form.ts";
import { showThrown, type Thrown } from "./thrown.ts";

/** What the path of a function of the server begins with. */
export const CALL_PREFIX = "/_app/fn";

/**
 * The pattern of the route of a function of the server: under the path
 * that the pages behind the same layouts have in common, with the
 * parameters of that path, and the function's name at its end.
 */
export function callPattern(prefix: string, id: string): string {
	return CALL_PREFIX + (prefix === "/" ? "" : prefix) + "/" + id;
}

/**
 * The path of a function of the server, for a page with these parameters.
 *
 * @throws {Error} For a parameter that the page does not have.
 */
export function callPath(
	prefix: string,
	id: string,
	params: Readonly<Record<string, string>>,
): string {
	return callPattern(
		prefix.replace(/\{(\+?)([^}]+)\}/g, (_, rest: string, name: string) => {
			const value = Object.hasOwn(params, name) ? params[name] : undefined;
			if (value === undefined) {
				throw new Error(
					`A function of the server that is under ${prefix} was called for a page that has no \`${name}\` in its path`,
				);
			}

			// The rest of a path is kept as it came.
			return rest ? value : encodeURIComponent(value);
		}),
		id,
	);
}

/**
 * The query parameter that has what a query is called with. As every
 * parameter of the pages' own, its name begins with an underscore, which
 * leaves the others to the app.
 */
export const CALL_INPUT = "_input";

/**
 * A name for what a query is called with, as devalue wrote it: what the
 * path of the call ends with, so that the answer can be a file that a
 * host of files gives, which does not look at a query string. Letters of
 * one case and digits, and always as long: a name for a file anywhere.
 *
 * It is no secret and keeps nothing out. Two values of one name would be
 * given the same file, which 64 bits make unlikely enough.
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

/** What the path of a query has after the query's own: the key's place. */
export const QUERY_SUFFIX = ".json";

/** What became of a call. */
export type CallResult =
	| {
			ok: true;
			/** What the function returned. */
			data?: unknown;
	  }
	| {
			ok: false;
			status: number;
			/** What the function refused with, or an error with a name. */
			data?: unknown;
			/** What the schema found wrong, where it was that. */
			issues?: readonly FormIssue[];
			/**
			 * In development alone: what the function threw, or something
			 * before it, which the browser shows over the page.
			 */
			thrown?: Thrown;
	  };

/**
 * What the server answers a call with: what became of it, and the build
 * that answered, which is also what tells the answer from anything else
 * that may come in its place (see `PagePayload`).
 */
export type CallPayload = CallResult & { pages: string };

/** What a call can be told. */
export interface CallOptions {
	/**
	 * The browser stays where it is when the server redirects, as a layout
	 * does for a reader who is no longer signed in. The call is rejected
	 * either way, and its error says where to (`redirect`).
	 */
	stay?: boolean;
	/** Ends the request. The call is then rejected with what ended it. */
	signal?: AbortSignal;
}

/**
 * What a call of a function of the server is rejected with, when the
 * function did not return: it refused, its schema did not take what it was
 * given, something before it refused or redirected, or nothing came back.
 */
export class ServerCallError extends Error {
	/** The status of the answer, or 0 where there was none. */
	readonly status: number;
	/**
	 * What the function refused with (`refused(status, data)`), or the name
	 * and the details of an error with a name (`fail()`).
	 */
	readonly data: unknown;
	/** What the schema found wrong with what the function was given. */
	readonly issues: readonly FormIssue[] | undefined;
	/** Where the server redirected to, as a URL. */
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
 * A function of the server that changes something, and that the browser
 * calls: what `serverMutation()` returns. In the browser it asks the
 * server. On the server it is not to be called.
 *
 * `Input` is what it is called with (what its schema takes), and `Data`
 * what it gives (what the function returns).
 */
export interface ServerMutation<Input = undefined, Data = unknown> {
	(...args: CallArgs<Input>): Promise<Data>;
	/**
	 * The same function, called for the page at an address and not for the
	 * page that is shown: `rename.at("/orgs/acme")({ name })`.
	 *
	 * A function whose module is under a folder with a parameter
	 * (`orgs/[org]`) takes the parameter from the page that it is called
	 * for, and so is called from a page under that folder: from anywhere
	 * else the call throws. This says the page, from anywhere. The address
	 * is one of a page under the function's folder, and may be written from
	 * the page that is shown (`"../other"`).
	 *
	 * What the address has as a query string is sent with the call, for
	 * whatever before the function reads one. A call without `at()` sends
	 * nothing of the query string of the page that is shown.
	 */
	at(address: string): (...args: CallArgs<Input>) => Promise<Data>;
}

declare const QUERY: unique symbol;

/**
 * A function of the server that reads something, and that the browser
 * calls: what `serverQuery()` returns. As a `ServerMutation` is, but for
 * how the server is asked: with a GET, so that the answer can be kept.
 */
export interface ServerQuery<Input = undefined, Data = unknown> {
	(...args: CallArgs<Input>): Promise<Data>;
	/**
	 * The same function, called for the page at an address: see
	 * `ServerMutation`. A query that is asked with a query string of the
	 * address has an address of its own for each such string.
	 */
	at(address: string): (...args: CallArgs<Input>) => Promise<Data>;
	readonly [QUERY]?: true;
}

/** What the calls of the browser are made with: the page that is shown. */
export interface Caller {
	/** The parameters of the page that is shown. */
	params(): Readonly<Record<string, string>>;
	/** The place of that page among the routes, where a page is shown. */
	route(): number | undefined;
	/** The page of a path: its place among the routes, and its parameters. */
	find(
		path: string,
	): { route: number; params: Readonly<Record<string, string>> } | undefined;
	/** The address of that page, which a redirect is read from. */
	url(): string;
	/** Sends the browser to where the server redirected a call to. */
	go(url: string): void;
	/** `fetch`, unless something else is given. */
	fetch?: (url: string, init: RequestInit) => Promise<Response>;
}

let caller: Caller | undefined;

/**
 * Says what the calls of the browser are made with. The browser's entry
 * does, once its pages have started (`start()`).
 */
export function setCaller(next: Caller | undefined): void {
	caller = next;
}

// What a call of the browser is made with, once the pages have started.
function started(): Caller {
	if (!caller) {
		throw new Error(
			"A function of the server was called before the pages of the browser started (`start()`)",
		);
	}

	return caller;
}

// Asks the server and makes of its answer what the call gives, or what it
// is rejected with.
async function ask(
	from: Caller,
	url: string,
	init: RequestInit,
	options: CallOptions,
): Promise<unknown> {
	if (options.signal) init.signal = options.signal;

	let status: number;
	let value: unknown;
	try {
		const response = await (from.fetch ?? fetch)(url, init);
		status = response.status;
		const text = await response.text();
		try {
			value = parse(text);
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
		throw new ServerCallError(status);
	}

	const answer = value as
		CallPayload | { redirect: string; status: number; ok?: undefined };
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

const SENT = { accept: "application/json", "content-type": "application/json" };

// Where a call goes: the function's path for the page that is shown, or
// for the page at an address, with the query string of that address.
function placeOf(
	from: Caller,
	id: string,
	prefix: string,
	under: readonly number[] | undefined,
	address: string | undefined,
): { path: string; search: string } {
	if (address === undefined) {
		// By the page and not by the names of its parameters: another
		// folder's `[org]` is not this one's.
		if (under && !under.includes(from.route() ?? -1)) {
			throw new Error(
				`A function of the server that is under ${prefix} was called from a page that is not under it: it takes its parameters from the page that is shown. From anywhere else, say the page that it is called for: \`fn.at("/…")(…)\``,
			);
		}

		return { path: callPath(prefix, id, from.params()), search: "" };
	}

	const here = from.url();
	const url = new URL(address, here);
	if (url.origin !== new URL(here).origin) {
		throw new Error(
			`A function of the server was called for ${url.href}, which is no address of this app`,
		);
	}

	const search = url.search.slice(1);
	// A function without a parameter above it is the same for every page:
	// the address says a query string alone.
	if (!under) return { path: callPath(prefix, id, {}), search };

	const found = from.find(url.pathname);
	if (!found || !under.includes(found.route)) {
		throw new Error(
			`A function of the server that is under ${prefix} was called for ${url.pathname}, which is no page under it`,
		);
	}

	return { path: callPath(prefix, id, found.params), search };
}

/**
 * The browser's half of a mutation: what the plugin for the routes puts
 * in the place of `serverMutation()` in what the browser is given.
 *
 * @param id The name of the function.
 * @param prefix The path that it is under, as a pattern: it is filled in
 * with the parameters of the page that is shown, or of the one that
 * `at()` says.
 * @param under Where that path has a parameter: the places among the
 * routes of the pages that the function is behind, which are those that
 * it can be called for.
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
			const { path, search } = placeOf(from, id, prefix, under, address);
			return ask(
				from,
				search ? path + "?" + search : path,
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

/** The longest address that a query is asked at with a GET. */
const LONGEST = 2000;

/**
 * The browser's half of a query: what the plugin for the routes puts in
 * the place of `serverQuery()` in what the browser is given.
 *
 * The server is asked with a GET, at a path that ends with a name for
 * what the query is called with (`callKey()`) and with that in the query
 * string: one address for one answer, which a cache can keep and a host
 * of files can have as a file. What would make too long an address is
 * posted to the same path.
 */
export function query(
	id: string,
	prefix: string,
	under?: readonly number[],
): ServerQuery<any, any> {
	const calling =
		(address?: string) =>
		async (input?: unknown, options: CallOptions = {}) => {
			const from = started();
			const text = input === undefined ? "" : stringify(input);
			const place = placeOf(from, id, prefix, under, address);
			const { search } = place;
			// The server would take it for what the query is called with.
			if (search && new URLSearchParams(search).has(CALL_INPUT)) {
				throw new Error(
					`A query was called for an address with \`${CALL_INPUT}\` in its query string, which is where a query has what it is called with`,
				);
			}

			const path = place.path + "/" + callKey(text) + QUERY_SUFFIX;
			// What is asked without what the query is called with.
			const bare = search ? path + "?" + search : path;
			if (text === "") {
				return ask(
					from,
					bare,
					{ method: "GET", headers: { accept: "application/json" } },
					options,
				);
			}

			const url =
				path +
				"?" +
				CALL_INPUT +
				"=" +
				encodeURIComponent(text) +
				(search ? "&" + search : "");
			return ask(
				from,
				url.length > LONGEST ? bare : url,
				url.length > LONGEST
					? { method: "POST", headers: SENT, body: text }
					: { method: "GET", headers: { accept: "application/json" } },
				options,
			);
		};

	return Object.assign(calling(), {
		at: (address: string) => calling(address),
	});
}
