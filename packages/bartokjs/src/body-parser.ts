import { hooksOf, type Composer } from "./composer.ts";
import { failingWith, routeErrors } from "./declared.ts";
import { chain, type Chain } from "./http.ts";
import type { BaseContext } from "./request.ts";
import { responseProtocol } from "./response.ts";
import {
	routeSchemas,
	type RouteSchemas,
	type StandardSchema,
} from "./schema.ts";
import type { TAKES_BODY, TakesBody } from "./takes.ts";

/**
 * What a body parser needs to find: a request, and no `body` in the context
 * yet.
 *
 * A body can be read once. A second parser for the same request (one for
 * many routes, and another on one of them) cannot work, and this makes it a
 * type error where it is written. The types cannot see everything, a body
 * read by hand for one, so the parser also says so when it runs.
 */
export type UnreadBody = BaseContext & { body?: undefined };

// What a body parser says of itself, for `parseBody()` and for the meta of
// its routes.
export interface BodyReader {
	/** The content types that it takes, as its option has them. */
	contentTypes: readonly string[];
	/** Whether a `Content-Type` header is one of them. */
	accepts(header: string | null): boolean;
	/** What it checks the body with. */
	schema: StandardSchema<any, any> | undefined;
	/**
	 * The errors that its hook fails with by name, each with its status, but
	 * for the one of a schema.
	 */
	failsWith: Readonly<Record<string, number>>;
	/** Whether its hook gives `{ value, onCleanup }`, as `wrapDerive` takes it. */
	wraps: boolean;
}

// The hook of a body parser: it gives the body or a response. What a 415
// names is its own content types, unless it is told others.
type Read = (ctx: any, accepted?: readonly string[]) => unknown;

const readers = new WeakMap<Read, BodyReader>();

// The chain of a body parser: its hook, and what it takes in the meta of
// the routes after it. Not part of the package's interface.
export function bodyParser(
	read: Read,
	reader: BodyReader,
): Chain<any, any, any> {
	readers.set(read, reader);
	const built = chain()
		.meta(routeSchemas, (current) => withTypes(current, [reader]))
		.meta(routeErrors, failingWith(failuresOf([reader])));
	return reader.wraps
		? built.wrapDerive("body", read as () => { value: unknown })
		: built.derive("body", read);
}

// What parsers fail with between them, for the meta: what each says, and the
// error of a schema where one of them has a schema.
function failuresOf(found: readonly BodyReader[]): Record<string, number> {
	const failures: Record<string, number> = {};
	for (const reader of found) {
		Object.assign(failures, reader.failsWith);
		if (reader.schema) failures.schemaMismatch = 422;
	}
	return failures;
}

function withTypes(
	current: RouteSchemas,
	found: readonly BodyReader[],
): RouteSchemas {
	const bodyTypes: RouteSchemas["bodyTypes"] = {};
	for (const reader of found) {
		for (const type of reader.contentTypes) {
			// The first one that takes a type is the one that reads it.
			if (!(type in bodyTypes)) bodyTypes[type] = reader.schema;
		}
	}
	return { ...current, bodyTypes };
}

const NOT_A_PARSER =
	"parseBody() takes body parsers as they are made: what parseJson(), parseFormData(), parseText(), parseBytes() and parseEncoded() return, with nothing added to it";

function readerOf(parser: object): { read: Read; reader: BodyReader } {
	let found: { read: Read; reader: BodyReader } | undefined;
	for (const hook of hooksOf(
		parser as Composer<any, any, any, any, any, any>,
	)) {
		const reader = hook.fn && readers.get(hook.fn);
		if (reader && !found) {
			found = { read: hook.fn!, reader };
			continue;
		}

		// Beside its hook a parser has an entry of the meta, and nothing else.
		if (hook.fn || hook.key) throw new TypeError(NOT_A_PARSER);
	}

	if (!found) throw new TypeError(NOT_A_PARSER);
	return found;
}

export const isResponse = (value: unknown): boolean =>
	responseProtocol.isTyped(value) || responseProtocol.isSerialized(value);

// What a parser without a cleanup gives, as `wrapDerive` takes it.
const wrapped = (result: unknown): unknown =>
	typeof (result as PromiseLike<unknown> | undefined)?.then === "function"
		? (result as PromiseLike<unknown>).then(wrapped)
		: isResponse(result)
			? result
			: { value: result };

type AnyParser = Composer<any, any, any, any, any, any>;

type BodyOf<Parser> =
	Parser extends Composer<any, infer Provides, any, any, any, any>
		? Provides extends { body: infer Body }
			? Body
			: never
		: never;

type TypesOf<Parser> =
	Parser extends Composer<any, infer Provides, any, any, any, any>
		? typeof TAKES_BODY extends keyof Provides
			? Provides[typeof TAKES_BODY] extends infer Marker
				? Marker extends [infer Types]
					? Types
					: never
				: never
			: {}
		: never;

type ProducedBy<Parser> =
	Parser extends Composer<any, any, any, any, infer Produced, any>
		? Produced
		: never;

// The content types of all of them, in one object.
type Merged<Types> = (
	Types extends unknown ? (types: Types) => void : never
) extends (types: infer All) => void
	? { [K in keyof All]: All[K] }
	: never;

/**
 * Reads the body with the one of several parsers that takes its content
 * type, for a route that takes more than one kind of body:
 *
 * ```ts
 * app.post(
 * 	"/articles",
 * 	parseBody(
 * 		parseJson(NewArticle),
 * 		parseFormData({ schema: NewArticleForm, files: ["cover"] }),
 * 	),
 * 	(ctx) => json(create(ctx.body)),
 * );
 * ```
 *
 * - Each parser keeps its own options, its own limits and its own schema.
 * - `ctx.body` is what any of them gives. Two schemas that give the same
 *   thing leave a handler that need not know what was sent. Otherwise it
 *   is told apart by what it is (`ctx.body instanceof FormData`), or by
 *   what the schemas put in it.
 * - A content type that two of them take is read by the first.
 * - A request whose content type none of them takes is left to the first:
 *   it answers as it does alone, with the error `unsupportedMediaType`
 *   (415), which names the content types of all of them, or with what it
 *   makes of a request without a body.
 *
 * A typed client is given what each of them takes, by content type.
 *
 * **A parser that takes a form gives up what a JSON parser alone has**: a
 * form on another site cannot send `application/json`, but it can send a
 * form, with the cookies of the visitor. A route that takes both is as open
 * to that as a route that takes a form. `csrf()` before it closes both.
 */
export function parseBody<
	const Parsers extends readonly [AnyParser, ...AnyParser[]],
>(
	...parsers: Parsers
): Chain<
	{ body: BodyOf<Parsers[number]> } & TakesBody<
		Merged<TypesOf<Parsers[number]>>
	>,
	UnreadBody,
	ProducedBy<Parsers[number]>
> {
	const found = parsers.map(readerOf);
	const first = found[0]!;
	const accepted = found.flatMap(({ reader }) => reader.contentTypes);

	const pick = (ctx: BaseContext) => {
		const header = ctx.request.headers.get("content-type");
		for (const entry of found) {
			if (entry.reader.accepts(header)) return entry;
		}
		return first;
	};

	const built = chain()
		.meta(routeSchemas, (current) =>
			withTypes(
				current,
				found.map(({ reader }) => reader),
			),
		)
		.meta(
			routeErrors,
			failingWith(failuresOf(found.map(({ reader }) => reader))),
		);

	// A parser that stores files has something to clean up, which only a
	// hook that wraps can say.
	return (
		found.some(({ reader }) => reader.wraps)
			? built.wrapDerive("body", (ctx) => {
					const { read, reader } = pick(ctx);
					const result = read(ctx, accepted);
					return (reader.wraps ? result : wrapped(result)) as {
						value: unknown;
					};
				})
			: built.derive("body", (ctx) => pick(ctx).read(ctx, accepted))
	) as Chain<any, any, any>;
}
