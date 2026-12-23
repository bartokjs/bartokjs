import { defineMeta } from "./composer.ts";
import type { JsonType, TypedResponse } from "./response.ts";
import type { StandardSchema } from "./schema.ts";

/**
 * What the declarations in a chain's responses are made of: a typed
 * response by its shape, so that it goes where the typed responses of a
 * chain go (through `use()`, to the routes after a hook, through an error
 * map), and one of no status, of no content type and of no body, so that
 * a property that is read of the responses of one status
 * (`Extract<R, { status: 404 }>["typedBody"]`) has nothing of it.
 */
export interface Marker extends TypedResponse<never, never, never, never> {
	readonly $clientBody: never;
}

declare const DECLARES: unique symbol;

/**
 * Among the responses of a chain or of a route: the statuses that were
 * declared for it, with `responses()` or `schema({ response })`. Type only:
 * no response is ever one.
 *
 * It is a typed response by its shape, of no status, so that it goes where
 * the typed responses of a chain go: through `use()`, to the routes after a
 * hook, and through an error map. `Undeclared` reads it there, and a typed
 * client passes it over.
 */
export interface Declares<Status extends number> extends Marker {
	readonly [DECLARES]: Status;
}

declare const RAISES: unique symbol;

/**
 * Among the responses of a chain or of a route: the names of the errors
 * that were declared there, with `failsWith()`. Type only, and a
 * typed response by its shape, as {@link Declares} is.
 */
export interface FailsWith<Name extends string> extends Marker {
	readonly [RAISES]: Name;
}

declare const RAISED: unique symbol;

/**
 * Among the responses of a route: an error that the route fails with and that
 * an entry of the error map answers, by its name, with the statuses that
 * the entry declared for it (`responses(map, fn)`). Type only, as
 * {@link Declares} is. The statuses are declared for the route where the
 * route declares the error (`failsWith()`): `Undeclared` sees to
 * that.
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
	/** For a tool that describes the app. */
	readonly description?: string;
	/**
	 * The body, by media type without parameters (`text/csv`, or a range:
	 * `image/*`, `*\/*`): a schema, or `true` for a body that has none,
	 * such as a file. Without it, nothing is declared of a body.
	 */
	readonly content?: {
		readonly [type: string]: StandardSchema<any, any> | true;
	};
	/**
	 * The headers of the response, by name: a schema for the value, or
	 * `true` for any string. For a tool that describes the app: no type
	 * holds a response to them.
	 */
	readonly headers?: {
		readonly [name: string]: StandardSchema<any, any> | true;
	};
}

/**
 * What is declared as answered, by status: a schema for a body of JSON,
 * `true` for the status alone, which says nothing of a body, or a
 * {@link DeclaredResponse} for another content type, more than one, the
 * headers, or a description.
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
 * The typed responses that a declaration has: any of a status that is
 * declared without a body, and for each status with one a response of each
 * of its content types whose body is what the schema takes. A schema alone
 * is for JSON.
 */
export type AnsweredBy<Map> =
	| TypedResponse<
			unknown,
			{
				[Status in keyof Map & number]: Map[Status] extends
					StandardSchema<any, any> | { readonly content: object }
					? never
					: Status;
			}[keyof Map & number],
			string | undefined,
			unknown
	  >
	| Bodies<Map>;

/**
 * What was declared for a route, by status: every declaration for the
 * status, in the order of the chain. A schema alone is there as the
 * content of `application/json`, and a status alone as a declaration with
 * nothing in it.
 */
export interface RouteResponses {
	readonly [status: number]: readonly DeclaredResponse[];
}

/**
 * The entry of a route's meta that has what its chains declared that the
 * route answers with: `responses()` and `schema({ response })` write it,
 * for tools that describe an app. Nothing reads it to decide what to send.
 */
export const routeResponses = defineMeta<RouteResponses>({}, "responses");

/**
 * The entry of a route's meta that has what the entries of the error maps
 * before the route declared, by the name of the error. An entry of an error
 * map that declares nothing has no entry here.
 */
export const errorResponses = defineMeta<
	Readonly<Record<string, RouteResponses>>
>({}, "errorResponses");

/**
 * The entry of a route's meta that has the errors that the route can fail with
 * by name, each with the status that it has when no error map answers it.
 * `failsWith()` writes it, and so does everything of Bartok's own that fails with
 * an error. For tools that describe an app: nothing reads it to decide what
 * to send.
 */
export const routeErrors = defineMeta<Readonly<Record<string, number>>>(
	{},
	"errors",
);

/** What the meta is after errors were declared, given what it was. */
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

/** What the meta is after a declaration, given what it was. */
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
