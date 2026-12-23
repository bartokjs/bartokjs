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
 * Context that a body parser requires: a request, and no `body` in the
 * context yet.
 *
 * A body can only be read once. A second parser for the same request (one
 * for many routes, and another on one of them) does not work, and this type
 * makes it a type error where the second parser is added. Types do not
 * catch every case, such as a body that was read by hand, so the parser
 * also throws when it runs.
 */
export type UnreadBody = BaseContext & { body?: undefined };

// What a body parser says of itself, for `parseBody()` and for the meta of
// its routes.
export interface BodyReader {
	/** Content types that the parser accepts, as its option lists them. */
	contentTypes: readonly string[];
	/** Returns whether a `Content-Type` header is one of the accepted types. */
	accepts(header: string | null): boolean;
	/** Schema that the parser validates the body with. */
	schema: StandardSchema<any, any> | undefined;
	/**
	 * Errors that the parser's hook fails with by name, with their status
	 * codes, except the schema's error.
	 */
	failsWith: Readonly<Record<string, number>>;
	/**
	 * Whether the parser's hook returns `{ value, onCleanup }`, as
	 * `wrapDerive()` expects.
	 */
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
	"parseBody() only takes body parsers as parseJson(), parseFormData(), parseText(), parseBytes(), and parseEncoded() return them, with nothing added";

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
 * Reads the body with whichever of several body parsers accepts its
 * content type, for a route that accepts more than one content type:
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
 * - Each parser keeps its own options, limits, and schema.
 * - The type of `ctx.body` is the union of the parsers' outputs. When two
 *   schemas have the same output, the handler does not need to know which
 *   format was sent. Otherwise, distinguish the bodies by their class
 *   (`ctx.body instanceof FormData`) or by a property that the schemas add.
 * - When two parsers accept the same content type, the first one reads the
 *   body.
 * - The first parser also handles a request whose content type none of the
 *   parsers accepts. It responds as it does alone: with the error
 *   `unsupportedMediaType` (415), which names the content types of all the
 *   parsers, or with its own result for a request without a body.
 *
 * For a typed client, the route's type has the body that each parser
 * accepts, by content type.
 *
 * **A route that accepts a form is open to forms on other sites.** A form
 * on another site cannot send `application/json`, but it can send a form,
 * with the visitor's cookies. A route that accepts both JSON and a form is
 * as open as a route that accepts a form. `csrf()` before `parseBody()`
 * protects both.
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
