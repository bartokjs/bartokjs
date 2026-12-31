import {
	NO_MATCH,
	type NoMatch,
	type RedirectStatus,
	type Rewrite,
	type SerializedResponse,
	type TypedResponse,
} from "bartokjs";

// Bartok's own two, for a page to import with the others. They are the
// same values, so a hook can return them too.
export { NO_MATCH, rewrite, type NoMatch, type Rewrite } from "bartokjs";

/**
 * Outcomes that a load function or a before-load function can return in
 * place of data: Bartok's `NO_MATCH` and `rewrite(path)`, a redirect, and a
 * refusal.
 */
export type Outcome = NoMatch | Rewrite | Redirect | Refused;

/**
 * A response that a load function or a before-load function can return, as
 * a hook can. A refusal (`refusal()`) is a failure of the level, as after
 * `refused()`. So is a named error (`fail()`), and the level's boundary
 * receives the error's name. A redirect is handled as a redirect. Any other
 * response is sent as it is.
 */
export type Answer = TypedResponse | SerializedResponse;

/** Options of `loaded()`, besides the props. */
export interface LoadedOptions<Common extends object = {}> {
	/**
	 * Values for the common data, which the levels read through their
	 * `common` export, the layouts above included. An inner level's values
	 * override an outer level's.
	 */
	common?: Common;
	/**
	 * The page's status code. When several levels set one, the innermost
	 * level's status code is used.
	 */
	status?: number;
	/**
	 * The page's response headers. An inner level's header overrides an
	 * outer level's, except for list headers (see `LIST_HEADERS`), which are
	 * joined.
	 */
	headers?: Readonly<Record<string, string>>;
}

declare const LOADED: unique symbol;
declare const REDIRECT: unique symbol;
declare const REFUSED: unique symbol;

/** Return type of `loaded()`. */
export interface Loaded<Props extends object, Common extends object> {
	readonly [LOADED]: [Props, Common];
}

/** Return type of `redirect()`. */
export interface Redirect {
	readonly [REDIRECT]: true;
}

/** Return type of `refused()`. */
export interface Refused<Data = unknown> {
	readonly [REFUSED]: Data;
}

// The classes are not what the types above say, so that nothing can be
// read from an outcome and nothing but these functions can make one. What
// comes out of JSON is never one of them.

// An outcome is known by a mark and not by its class. In development, a
// page's module can have another copy of this module than the generated
// routes have (seen after a reload that failed halfway), and an outcome of
// that copy is one here too: a 404 from `loaded()` was a 500 otherwise. The
// mark is a symbol of the registry, which every copy has and JSON has not.
const KIND = Symbol.for("@bartokjs/pages:outcome");

const isKind = (value: unknown, kind: string): boolean =>
	typeof value === "object" &&
	value !== null &&
	(value as { [KIND]?: unknown })[KIND] === kind;

export class LoadedOutcome {
	static [Symbol.hasInstance](value: unknown): value is LoadedOutcome {
		return isKind(value, "loaded");
	}

	readonly [KIND] = "loaded";

	constructor(
		readonly props: object,
		readonly options: LoadedOptions<object>,
	) {}
}

export class RedirectOutcome {
	static [Symbol.hasInstance](value: unknown): value is RedirectOutcome {
		return isKind(value, "redirect");
	}

	readonly [KIND] = "redirect";

	constructor(
		readonly to: string,
		readonly status: RedirectStatus,
	) {}
}

export class RefusedOutcome {
	static [Symbol.hasInstance](value: unknown): value is RefusedOutcome {
		return isKind(value, "refused");
	}

	readonly [KIND] = "refused";

	constructor(
		readonly status: number,
		readonly data: unknown,
	) {}
}

/**
 * Returns a load function's props together with its options: common data, a
 * status code, and headers. A load function that only has props returns the
 * props as they are.
 */
export function loaded<
	const Props extends object,
	const Common extends object = {},
>(props: Props, options: LoadedOptions<Common> = {}): Loaded<Props, Common> {
	return new LoadedOutcome(props, options) as unknown as Loaded<Props, Common>;
}

/**
 * Redirects the client to another URL. By default, the status code is 302.
 * The page route responds with the status code and a `Location` header. The
 * data route reports the redirect in its body, because a client that
 * requests the data with `fetch()` would follow a `Location` header and
 * receive a page.
 */
export function redirect(
	to: string,
	options: { status?: RedirectStatus } = {},
): Redirect {
	return new RedirectOutcome(to, options.status ?? 302) as unknown as Redirect;
}

/**
 * Refuses the request at a level, with a status code. A `Boundary` is shown
 * in place of the level that refused, and receives the status code and the
 * data. The client receives the data as it is.
 *
 * A hook cannot return it. In a level's `serverHooks`, use `refusal()`,
 * which returns a response.
 */
export function refused<const Data = undefined>(
	status: number,
	data?: Data,
): Refused<Data> {
	return new RefusedOutcome(status, data) as unknown as Refused<Data>;
}

// `NO_MATCH` and what `rewrite()` returns are of one class, which Bartok
// keeps to itself.
const Rerouted = (
	Object.getPrototypeOf(NO_MATCH) as {
		constructor: new (...args: never[]) => object;
	}
).constructor;

/** Returns whether a value is `NO_MATCH` or a result of `rewrite()`. */
export function isReroute(value: unknown): value is NoMatch | Rewrite {
	return value instanceof Rerouted;
}

type Returned<F> = F extends (...args: any[]) => infer R ? Awaited<R> : never;

/** Props that a load function returns, inferred from the function's type. */
export type DataOf<F> = [Returned<F>] extends [never]
	? {}
	: PropsOf<Exclude<Returned<F>, Outcome | Answer>>;

type PropsOf<T> =
	T extends Loaded<infer Props, any>
		? Props
		: T extends undefined | void
			? {}
			: T;

/** Common data that a load function sets, inferred from the function's type. */
export type CommonOf<F> =
	Exclude<Returned<F>, Outcome | Answer> extends infer T
		? T extends Loaded<any, infer Common>
			? Common
			: {}
		: never;

/**
 * Locals that a before-load function passes to the levels inside, inferred
 * from the function's type.
 */
export type GivenBy<F> = [Returned<F>] extends [never]
	? {}
	: Exclude<Returned<F>, Outcome | Answer | undefined | void>;
