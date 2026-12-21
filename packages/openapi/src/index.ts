import {
	BartokResponse,
	chain,
	defineMeta,
	errorResponses,
	meta,
	routeErrors,
	routeResponses,
	routeSchemas,
	type ResolvedRoute,
	type StandardSchema,
} from "bartokjs";

/** A JSON Schema, as a schema library writes it. */
export type JsonSchema = Record<string, unknown>;

/** What a document says about itself: the `info` of OpenAPI. */
export interface OpenApiInfo {
	title: string;
	version: string;
	summary?: string;
	description?: string;
	termsOfService?: string;
	contact?: { name?: string; url?: string; email?: string };
	license?: { name: string; identifier?: string; url?: string };
}

export interface OpenApiOptions {
	info: OpenApiInfo;
	/** Where the API is, for a tool that sends requests to it. */
	servers?: readonly { url: string; description?: string }[];
	/**
	 * The path that `openapi()` answers with the document at, under the
	 * prefix of where it is used. `/openapi.json` unless given, and `false`
	 * for no route.
	 */
	path?: string | false;
	/**
	 * Writes a schema as JSON Schema, for a library whose schemas do not
	 * do it themselves (Standard JSON Schema). Asked first for every schema.
	 * `undefined` leaves a schema to its library.
	 */
	toJsonSchema?: (schema: StandardSchema<any, any>) => JsonSchema | undefined;
}

/** What a route says about itself in words: `describe()` sets them. */
export interface OperationWords {
	summary?: string;
	description?: string;
	tags?: readonly string[];
	operationId?: string;
	deprecated?: boolean;
	/** Leaves the route out of the document. */
	hidden?: boolean;
}

/** The entry of a route's meta that has what `describe()` said. */
export const operationWords = defineMeta<OperationWords>({}, "openapi");

/**
 * Says what a route is, in words, for the document: a chain for one route,
 * or for the routes after it. What is said later replaces what was said
 * before, field by field.
 *
 * ```ts
 * app.get("/notes/{id}", describe({ summary: "A note", tags: ["notes"] }), getNote);
 * ```
 */
export function describe(words: OperationWords) {
	return meta(operationWords, (current) => ({ ...current, ...words }));
}

/** An operation of the document. */
export interface OpenApiOperation {
	summary?: string;
	description?: string;
	tags?: readonly string[];
	operationId?: string;
	deprecated?: boolean;
	parameters?: OpenApiParameter[];
	requestBody?: {
		required: boolean;
		content: Record<string, { schema?: JsonSchema }>;
	};
	responses?: Record<string, OpenApiResponse>;
}

export interface OpenApiParameter {
	name: string;
	in: "path" | "query";
	required?: boolean;
	schema: JsonSchema;
}

export interface OpenApiResponse {
	description: string;
	content?: Record<string, { schema: JsonSchema }>;
}

/** An OpenAPI document, of what this package writes of one. */
export interface OpenApiDocument {
	openapi: "3.1.0";
	info: OpenApiInfo;
	servers?: readonly { url: string; description?: string }[];
	paths: Record<string, Record<string, OpenApiOperation>>;
}

// The methods that a path of OpenAPI 3.1 has operations for.
const METHODS = new Set([
	"GET",
	"PUT",
	"POST",
	"DELETE",
	"OPTIONS",
	"HEAD",
	"PATCH",
	"TRACE",
]);

const REASONS: Record<number, string> = {
	200: "OK",
	201: "Created",
	202: "Accepted",
	204: "No Content",
	301: "Moved Permanently",
	302: "Found",
	303: "See Other",
	304: "Not Modified",
	307: "Temporary Redirect",
	308: "Permanent Redirect",
	400: "Bad Request",
	401: "Unauthorized",
	403: "Forbidden",
	404: "Not Found",
	405: "Method Not Allowed",
	406: "Not Acceptable",
	409: "Conflict",
	410: "Gone",
	412: "Precondition Failed",
	413: "Content Too Large",
	415: "Unsupported Media Type",
	422: "Unprocessable Content",
	429: "Too Many Requests",
	500: "Internal Server Error",
	501: "Not Implemented",
	502: "Bad Gateway",
	503: "Service Unavailable",
	504: "Gateway Timeout",
};

/**
 * The OpenAPI document of routes, as an `onRoutesResolved` hook receives
 * them, from what the routes declare: their patterns, the schemas of
 * `schema()` and of the body parsers, the responses of
 * `schema({ response })` and `responses()`, the errors that the routes
 * raise (`raises()`, and Bartok's own) as the error map's entries declare
 * them, and the words of `describe()`.
 *
 * A route for every method, and one for a method that OpenAPI has no
 * operation for, is left out. So is a route that a route hook added.
 *
 * ```ts
 * chain().onRoutesResolved(({ routes }) => {
 * 	writeFileSync("openapi.json", JSON.stringify(describeRoutes(routes, options)));
 * });
 * ```
 */
export function describeRoutes(
	routes: readonly ResolvedRoute[],
	options: OpenApiOptions,
): OpenApiDocument {
	const paths: OpenApiDocument["paths"] = {};

	for (const route of routes) {
		if (route.generated || !METHODS.has(route.method)) continue;
		const words = operationWords.get(route);
		if (words.hidden) continue;

		const where = `${route.method} ${route.pattern}`;
		const jsonSchema = (schema: StandardSchema<any, any>, part: string) => {
			try {
				return toJsonSchema(schema, options);
			} catch (error) {
				throw new Error(
					`${where}: the schema of ${part} cannot be written as JSON Schema`,
					{ cause: error },
				);
			}
		};

		const schemas = routeSchemas.get(route);
		const parameters: OpenApiParameter[] = [];

		// The parameters of the pattern, each with what the schema of the
		// parameters says of it, where it says something.
		const ofParams =
			schemas.params &&
			properties(jsonSchema(schemas.params, "the parameters"));
		const path = route.pattern.replace(/\{\+?([^}]+)\}/g, (_, name: string) => {
			parameters.push({
				name,
				in: "path",
				required: true,
				schema: ofParams?.properties[name] ?? { type: "string" },
			});
			return `{${name}}`;
		});

		// A query is described where its schema is an object: a parameter
		// for each of its keys.
		const ofQuery =
			schemas.query && properties(jsonSchema(schemas.query, "the query"));
		if (ofQuery) {
			for (const [name, schema] of Object.entries(ofQuery.properties)) {
				parameters.push({
					name,
					in: "query",
					...(ofQuery.required.includes(name) && { required: true }),
					schema,
				});
			}
		}

		const operation: OpenApiOperation = {};
		if (words.summary !== undefined) operation.summary = words.summary;
		if (words.description !== undefined) {
			operation.description = words.description;
		}
		if (words.tags !== undefined) operation.tags = words.tags;
		if (words.operationId !== undefined) {
			operation.operationId = words.operationId;
		}
		if (words.deprecated) operation.deprecated = true;
		if (parameters.length > 0) operation.parameters = parameters;

		// A body, by the content types that the route's parser takes. What
		// `schema({ body })` checks comes after the parser, whatever the type.
		const types = schemas.bodyTypes ?? (schemas.body && { "*/*": undefined });
		if (types) {
			const content: Record<string, { schema?: JsonSchema }> = {};
			for (const [type, own] of Object.entries(types)) {
				const schema = own ?? schemas.body;
				const written = schema && jsonSchema(schema, "the body");
				content[type] = written ? { schema: written } : {};
			}
			operation.requestBody = { required: true, content };
		}

		// What the route declared, and then what each error that it can
		// raise is answered with: what the error map's entry declared, or
		// else the error's own response, which has its status and no body.
		const declared: Record<string, readonly (StandardSchema | true)[]> = {
			...routeResponses.get(route),
		};
		const add = (status: string | number, schema: StandardSchema | true) => {
			const list = declared[status] ?? [];
			if (!list.includes(schema)) declared[status] = [...list, schema];
		};
		const answered = errorResponses.get(route);
		for (const [name, own] of Object.entries(routeErrors.get(route))) {
			const entry = answered[name];
			if (entry === undefined) {
				add(own, true);
				continue;
			}
			for (const [status, list] of Object.entries(entry)) {
				for (const schema of list as readonly (StandardSchema | true)[]) {
					add(status, schema);
				}
			}
		}

		const responses: Record<string, OpenApiResponse> = {};
		for (const [status, list] of Object.entries(declared)) {
			const bodies: JsonSchema[] = [];
			for (const schema of list as readonly (StandardSchema | true)[]) {
				if (schema === true) continue;
				const written = jsonSchema(schema, `the ${status}`);
				if (written) bodies.push(written);
			}
			const response: OpenApiResponse = {
				description: REASONS[Number(status)] ?? `Status ${status}`,
			};
			if (bodies.length > 0) {
				response.content = {
					"application/json": {
						schema: bodies.length === 1 ? bodies[0]! : { anyOf: bodies },
					},
				};
			}
			responses[status] = response;
		}
		if (Object.keys(responses).length > 0) operation.responses = responses;

		// Two routes of one method and pattern, of which the first declines,
		// are one operation: the first one's, with the responses of both.
		const method = route.method.toLowerCase();
		const operations = (paths[path] ??= {});
		const first = operations[method];
		if (first === undefined) {
			operations[method] = operation;
		} else if (operation.responses) {
			first.responses = { ...operation.responses, ...first.responses };
		}
	}

	return {
		openapi: "3.1.0",
		info: options.info,
		...(options.servers && { servers: options.servers }),
		paths,
	};
}

interface StandardJsonSchema {
	readonly "~standard": {
		readonly jsonSchema?: {
			readonly input: (options: { target: string }) => JsonSchema;
		};
	};
}

// A schema is written as what a client sends and reads: the type that the
// schema takes, before anything that the schema makes of it.
function toJsonSchema(
	schema: StandardSchema<any, any>,
	options: OpenApiOptions,
): JsonSchema | undefined {
	const written =
		options.toJsonSchema?.(schema) ??
		(schema as StandardJsonSchema)["~standard"].jsonSchema?.input({
			target: "draft-2020-12",
		});
	if (written === undefined) return undefined;

	// The document says the dialect once, for every schema in it.
	const rest = { ...written };
	delete rest.$schema;
	return rest;
}

function properties(
	schema: JsonSchema | undefined,
): { properties: Record<string, JsonSchema>; required: string[] } | undefined {
	if (
		schema === undefined ||
		typeof schema.properties !== "object" ||
		schema.properties === null
	) {
		return undefined;
	}

	return {
		properties: schema.properties as Record<string, JsonSchema>,
		required: Array.isArray(schema.required)
			? (schema.required as string[])
			: [],
	};
}

/**
 * Describes the routes after it as an OpenAPI document, and answers with
 * the document at `/openapi.json`:
 *
 * ```ts
 * const app = bartok()
 * 	.use(openapi({ info: { title: "Notes", version: "1.0.0" } }))
 * 	.get("/notes/{id}", schema({ response: { 200: Note } }), getNote);
 * ```
 *
 * The document is made once, when the app's handler is created, and a
 * schema that cannot be written as JSON Schema is an error then.
 */
export function openapi(options: OpenApiOptions) {
	return chain().onRoutesResolved(({ routes, add, prefix }) => {
		const path = options.path ?? "/openapi.json";
		if (path === false) return;

		const body = JSON.stringify(describeRoutes(routes, options));
		add("GET", (prefix === "/" ? "" : prefix) + path, () => {
			const response = new BartokResponse(body);
			response.contentType = "application/json";
			return response;
		});
	});
}
