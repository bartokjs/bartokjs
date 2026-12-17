import {
	NO_MATCH,
	type NoMatch,
	type Rewrite,
	type SerializedResponse,
	type TypedResponse,
} from "@bartokjs/bartok";

/**
 * What a load or a before-load can return in place of what it was asked
 * for: Bartok's own `NO_MATCH` and `rewrite(path)`, a redirect, a refusal.
 */
export type Outcome = NoMatch | Rewrite | Redirect | Refused;

/**
 * A response, which a load or a before-load can return as a hook can: an
 * error with a name (`fail()`) is a failure of the level, with the name for
 * its boundary, a redirect is a redirect, and anything else is the answer.
 */
export type Answer = TypedResponse | SerializedResponse;

/** What `loaded()` takes beside the props. */
export interface LoadedOptions<Common extends object = {}> {
	/**
	 * For the common part: what the layouts above read from below. The
	 * inner level wins.
	 */
	common?: Common;
	/** The status of the page. The innermost level that gives one wins. */
	status?: number;
	/**
	 * Headers of the page. The inner level wins, except for the ones that
	 * are lists (see `LIST_HEADERS`), which are joined.
	 */
	headers?: Readonly<Record<string, string>>;
}

declare const LOADED: unique symbol;
declare const REDIRECT: unique symbol;
declare const REFUSED: unique symbol;

/** What `loaded()` returns. */
export interface Loaded<Props extends object, Common extends object> {
	readonly [LOADED]: [Props, Common];
}

/** What `redirect()` returns. */
export interface Redirect {
	readonly [REDIRECT]: true;
}

/** What `refused()` returns. */
export interface Refused<Data = unknown> {
	readonly [REFUSED]: Data;
}

// The classes are not what the types above say, so that nothing can be
// read from an outcome and nothing but these functions can make one. What
// comes out of JSON is never one of them.

export class LoadedOutcome {
	constructor(
		readonly props: object,
		readonly options: LoadedOptions<object>,
	) {}
}

export class RedirectOutcome {
	constructor(
		readonly to: string,
		readonly status: number,
	) {}
}

export class RefusedOutcome {
	constructor(
		readonly status: number,
		readonly data: unknown,
	) {}
}

/**
 * The props of a load, with what else it decides: the common part, the
 * status, headers. A load that only has props returns them as they are.
 */
export function loaded<
	const Props extends object,
	const Common extends object = {},
>(props: Props, options: LoadedOptions<Common> = {}): Loaded<Props, Common> {
	return new LoadedOutcome(props, options) as unknown as Loaded<Props, Common>;
}

/**
 * Sends the client somewhere else. The page route answers with the status
 * and a `Location`; the data route says it in its body, since a client
 * that asks with `fetch` would follow the other and be handed a page.
 */
export function redirect(
	to: string,
	options: { status?: 301 | 302 | 303 | 307 | 308 } = {},
): Redirect {
	return new RedirectOutcome(to, options.status ?? 302) as unknown as Redirect;
}

/**
 * Refuses, with a status. A `Boundary` is shown in the place of the level
 * that refused, and is given the status and the data, which the client
 * gets as it is.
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

/** Whether a value is `NO_MATCH` or what `rewrite()` returned. */
export function isReroute(value: unknown): value is NoMatch | Rewrite {
	return value instanceof Rerouted;
}

type Returned<F> = F extends (...args: any[]) => infer R ? Awaited<R> : never;

/** The props that a load gives, from the type of the function. */
export type DataOf<F> = [Returned<F>] extends [never]
	? {}
	: PropsOf<Exclude<Returned<F>, Outcome | Answer>>;

type PropsOf<T> =
	T extends Loaded<infer Props, any>
		? Props
		: T extends undefined | void
			? {}
			: T;

/** What a load gives for the common part, from the type of the function. */
export type CommonOf<F> =
	Exclude<Returned<F>, Outcome | Answer> extends infer T
		? T extends Loaded<any, infer Common>
			? Common
			: {}
		: never;

/** What a before-load gives to the levels inside, from its type. */
export type GivenBy<F> = [Returned<F>] extends [never]
	? {}
	: Exclude<Returned<F>, Outcome | Answer | undefined | void>;
