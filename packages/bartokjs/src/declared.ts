import { defineMeta } from "./composer.ts";
import type { JsonType, TypedResponse } from "./response.ts";
import type { StandardSchema } from "./schema.ts";

/**
 * Base type of the declarations among a chain's responses. A declaration
 * is a typed response by its shape, so it travels where a chain's typed
 * responses travel: through `use()`, to the routes after a hook, and
 * through an error map. It has no status, content type, or body, so it
 * adds nothing to a property that is read from the responses of one status
 * (`Extract<R, { status: 404 }>["typedBody"]`).
 */
export interface Marker extends TypedResponse<never, never, never, never> {
	readonly "~clientBody": never;
}

declare const DECLARES: unique symbol;

/**
 * Declaration of the statuses that `responses()` or `schema({ response })`
 * declares for a chain or a route, among its responses. Exists only in the
 * types: no response has this type at run time.
 *
 * `Declares` is a typed response by its shape, with no status, so it
 * travels where a chain's typed responses travel: through `use()`, to the
 * routes after a hook, and through an error map. `Undeclared` reads it, and
 * the typed client ignores it.
 */
export interface Declares<Status extends number> extends Marker {
	readonly [DECLARES]: Status;
}

declare const RAISES: unique symbol;

/**
 * Declaration of the errors by name that `failsWith()` declares for a chain
 * or a route, among its responses. Exists only in the types, and is a typed
 * response by its shape, as {@link Declares} is.
 */
export interface FailsWith<Name extends string> extends Marker {
	readonly [RAISES]: Name;
}

declare const RAISED: unique symbol;

/**
 * Declaration of an error by name that a route fails with and that an error
 * map entry handles, with the statuses that the entry declares
 * (`responses(map, fn)`), among the route's responses. Exists only in the
 * types, as {@link Declares} does. `Undeclared` counts the statuses as
 * declared only for a route that declares the error (`failsWith()`).
 */
export interface MappedError<
	Name extends string,
	Status extends number,
> extends Marker {
	readonly [RAISED]: [Name, Status];
}

/**
 * A response of one status, declared in full.
 *
 * @example
 * ```ts
 * responses({
 * 	200: {
 * 		description: "The links, as JSON or as CSV",
 * 		content: { "application/json": Links, "text/csv": z.string() },
 * 		headers: { "x-total-count": z.string() },
 * 	},
 * });
 * ```
 */
export interface DeclaredResponse {
	/** Description of the response, for tools that describe the app. */
	readonly description?: string;
	/**
	 * Response body by media type, without parameters (`text/csv`, or a
	 * range such as `image/*` or `*\/*`). A value is a schema, or `true` for
	 * a body without a schema, such as a file. Without `content`, the body is
	 * not declared.
	 */
	readonly content?: {
		readonly [type: string]: StandardSchema<any, any> | true;
	};
	/**
	 * Response headers by name. A value is a schema for the header's value,
	 * or `true` for any string. Only tools that describe the app read
	 * `headers`. The type checker does not check a response's headers.
	 */
	readonly headers?: {
		readonly [name: string]: StandardSchema<any, any> | true;
	};
}

/**
 * Declared responses by status. A value is a schema for a JSON body, `true`
 * to declare the status without its body, or a {@link DeclaredResponse} to
 * declare another content type, several content types, the headers, or a
 * description.
 */
export interface ResponseSchemas {
	readonly [status: number]: StandardSchema<any, any> | true | DeclaredResponse;
}

// The content types that a declared media type has: itself with any
// parameters, or every type of a range.
type OfType<Type extends string> = Type extends "*/*"
	? string
	: Type extends `${infer Kind}/*`
		? `${Kind}/${string}`
		: Type | `${Type};${string}`;

// The statuses of a map that are declared with a body, each with what its
// bodies are by content type.
type Bodies<Map> = {
	[Status in keyof Map & number]: Map[Status] extends StandardSchema<
		infer Input,
		any
	>
		? TypedResponse<Input, Status, JsonType, unknown>
		: Map[Status] extends { readonly content: infer Content }
			? {
					[Type in keyof Content & string]: TypedResponse<
						Content[Type] extends StandardSchema<infer Input, any>
							? Input
							: unknown,
						Status,
						OfType<Type>,
						unknown
					>;
				}[keyof Content & string]
			: never;
}[keyof Map & number];

/**
 * Typed responses that a declaration allows. A status that is declared
 * without a body allows any typed response with that status. A status that
 * is declared with a body allows, for each of its content types, a response
 * whose body is the schema's input type. A schema alone declares a JSON
 * body.
 */
export type AnsweredBy<Map> =
	| TypedResponse<
			unknown,
			{
				[Status in keyof Map & number]: Map[Status] extends
					| StandardSchema<any, any>
					| { readonly content: object }
					? never
					: Status;
			}[keyof Map & number],
			string | undefined,
			unknown
	  >
	| Bodies<Map>;

/**
 * A route's declared responses by status. Each status has a list of its
 * declarations, in the chain's order. A schema alone is stored as the
 * content for `application/json`, and a status alone as an empty
 * declaration.
 */
export interface RouteResponses {
	readonly [status: number]: readonly DeclaredResponse[];
}

/**
 * Meta entry with the responses that a route's chains declare.
 * `responses()` and `schema({ response })` write it. Tools that describe an
 * app read it, and so does `checkResponses()`.
 */
export const routeResponses = defineMeta<RouteResponses>({}, "responses");

/**
 * Meta entry with the responses that the error map entries before a route
 * declare, by the error's name. An error map entry that declares no
 * response has no entry here.
 */
export const errorResponses = defineMeta<
	Readonly<Record<string, RouteResponses>>
>({}, "errorResponses");

/**
 * Meta entry with the responses that the error map's fallback before a
 * route declares, by status. A declared status describes the fallback's
 * response for the errors of that status. `undefined` when there is no
 * fallback, or when the fallback declares no response.
 */
export const errorFallbackResponses = defineMeta<RouteResponses | undefined>(
	undefined,
	"errorFallbackResponses",
);

/**
 * Meta entry with the errors by name that a route can fail with, each with
 * its status when no error map entry handles it. `failsWith()` writes it,
 * and so do Bartok's own parsers and plugins that fail with an error. Tools
 * that describe an app read it, and so does `checkResponses()`.
 */
export const routeErrors = defineMeta<Readonly<Record<string, number>>>(
	{},
	"errors",
);

/**
 * Returns a function that takes the value of `routeErrors` and returns it
 * with the declared errors added.
 */
export function failingWith(
	map: Readonly<Record<string, number>>,
): (current: Readonly<Record<string, number>>) => Record<string, number> {
	for (const name of Object.keys(map)) {
		const status = map[name]!;
		if (!Number.isInteger(status) || status < 100 || status > 599) {
			throw new TypeError(
				`Invalid status code ${String(status)} for the error "${name}": it must be a whole number from 100 to 599`,
			);
		}
	}

	return (current) => ({ ...current, ...map });
}

// A status alone, and a schema alone as what it is short for: one object
// for each, so that what is declared twice is found to be there.
const ALONE: DeclaredResponse = Object.freeze({});
const asJson = new WeakMap<object, DeclaredResponse>();

function inFull(
	declared: StandardSchema<any, any> | true | DeclaredResponse,
	status: number,
): DeclaredResponse {
	if (declared === true) return ALONE;
	if ("~standard" in declared) {
		let full = asJson.get(declared);
		if (full === undefined) {
			full = { content: { "application/json": declared } };
			asJson.set(declared, full);
		}
		return full;
	}

	for (const type of Object.keys(declared.content ?? {})) {
		if (!/^[^\s/;,]+\/[^\s/;,]+$/.test(type)) {
			throw new TypeError(
				`Invalid media type "${type}" for the status ${String(status)}: a body is declared by its media type without parameters, such as "application/json"`,
			);
		}
	}
	return declared;
}

/**
 * Returns a function that takes the value of `routeResponses` and returns
 * it with the declaration added.
 */
export function declaring(
	map: ResponseSchemas,
): (current: RouteResponses) => RouteResponses {
	const said: [number, DeclaredResponse][] = [];
	for (const key of Object.keys(map)) {
		const status = Number(key);
		if (!Number.isInteger(status) || status < 100 || status > 599) {
			throw new TypeError(
				`Invalid status code "${key}": a response is declared by a whole number from 100 to 599`,
			);
		}
		said.push([status, inFull((map as any)[key], status)]);
	}

	return (current) => {
		const next: Record<number, readonly DeclaredResponse[]> = {
			...current,
		};
		for (const [status, schema] of said) {
			const before = next[status];
			if (before === undefined) next[status] = [schema];
			else if (!before.includes(schema)) next[status] = [...before, schema];
		}
		return next;
	};
}
