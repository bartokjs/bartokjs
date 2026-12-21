import { defineMeta } from "./composer.ts";
import type { TypedResponse } from "./response.ts";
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
 * that were said to be raised there, with `raises()`. Type only, and a
 * typed response by its shape, as {@link Declares} is.
 */
export interface Raises<Name extends string> extends Marker {
	readonly [RAISES]: Name;
}

declare const RAISED: unique symbol;

/**
 * Among the responses of a route: an error that the route raises and that
 * an entry of the error map answers, by its name, with the statuses that
 * the entry declared for it (`responses(map, fn)`). Type only, as
 * {@link Declares} is. The statuses are declared for the route where the
 * route says that it raises the error (`raises()`): `Undeclared` sees to
 * that.
 */
export interface Raised<
	Name extends string,
	Status extends number,
> extends Marker {
	readonly [RAISED]: [Name, Status];
}

/**
 * What is declared as answered, by status: a schema for the body, or
 * `true` for the status alone, which says nothing of a body.
 */
export interface ResponseSchemas {
	readonly [status: number]: StandardSchema<any, any> | true;
}

/**
 * The typed responses that a declaration has: any of a status that is
 * declared alone, and for each status with a schema one whose body is what
 * the schema takes.
 */
export type AnsweredBy<Map> =
	| TypedResponse<
			unknown,
			{
				[Status in keyof Map & number]: Map[Status] extends true
					? Status
					: never;
			}[keyof Map & number],
			string | undefined,
			unknown
	  >
	| {
			[Status in keyof Map & number]: Map[Status] extends StandardSchema<
				infer Input,
				any
			>
				? TypedResponse<Input, Status, string, unknown>
				: never;
	  }[keyof Map & number];

/**
 * What was declared for a route, by status: every declaration for the
 * status, in the order of the chain.
 */
export interface RouteResponses {
	readonly [status: number]: readonly (StandardSchema<any, any> | true)[];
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
 * The entry of a route's meta that has the errors that the route can raise
 * by name, each with the status that it has when no error map answers it.
 * `raises()` writes it, and so does everything of Bartok's own that raises
 * an error. For tools that describe an app: nothing reads it to decide what
 * to send.
 */
export const routeErrors = defineMeta<Readonly<Record<string, number>>>(
	{},
	"errors",
);

/** What the meta is after errors were said to be raised, given what it was. */
export function raising(
	map: Readonly<Record<string, number>>,
): (current: Readonly<Record<string, number>>) => Record<string, number> {
	for (const name of Object.keys(map)) {
		const status = map[name]!;
		if (!Number.isInteger(status) || status < 100 || status > 599) {
			throw new TypeError(
				`An error is said with the status that it has, which ${String(status)} for "${name}" is not`,
			);
		}
	}

	return (current) => ({ ...current, ...map });
}

/** What the meta is after a declaration, given what it was. */
export function declaring(
	map: ResponseSchemas,
): (current: RouteResponses) => RouteResponses {
	const said: [number, StandardSchema<any, any> | true][] = [];
	for (const key of Object.keys(map)) {
		const status = Number(key);
		if (!Number.isInteger(status) || status < 100 || status > 599) {
			throw new TypeError(
				`A response is declared by its status, which "${key}" is not`,
			);
		}
		said.push([status, (map as any)[key]]);
	}

	return (current) => {
		const next: Record<number, readonly (StandardSchema<any, any> | true)[]> = {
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
