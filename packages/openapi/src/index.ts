import {
	BartokResponse,
	defineMeta,
	errorFallbackResponses,
	errorResponses,
	meta,
	plugin,
	routeErrors,
	routeResponses,
	routeSchemas,
	type BaseContext,
	type Chain,
	type DeclaredResponse,
	type ResolvedRoute,
	type StandardSchema,
} from "bartokjs";

/** A JSON Schema, as a schema library generates it. */
export type JsonSchema = Record<string, unknown>;

/** Metadata of the API: the document's `info` object. */
export interface OpenApiInfo {
	title: string;
	version: string;
	summary?: string;
	description?: string;
	termsOfService?: string;
	contact?: { name?: string; url?: string; email?: string };
	license?: { name: string; identifier?: string; url?: string };
}

/** An OpenAPI security scheme, which describes a method of authentication. */
export type OpenApiSecurityScheme = { description?: string } & (
	| { type: "http"; scheme: string; bearerFormat?: string }
	| { type: "apiKey"; name: string; in: "header" | "query" | "cookie" }
	| { type: "oauth2"; flows: Record<string, unknown> }
	| { type: "openIdConnect"; openIdConnectUrl: string }
	| { type: "mutualTLS" }
);

/**
 * OpenAPI security requirements: a list of alternatives. Each alternative
 * is an object that maps the schemes that it requires together to their
 * scopes. An empty list declares that no authentication is required.
 */
export type OpenApiSecurity = readonly Record<string, readonly string[]>[];

export interface OpenApiOptions<Requires extends object = any> {
	info: OpenApiInfo;
	/** Servers of the API, for tools that send requests to it. */
	servers?: readonly { url: string; description?: string }[];
	/** Tags that group the routes, with their descriptions, in order. */
	tags?: readonly { name: string; description?: string }[];
	/** Security schemes, by the names that `describe({ security })` uses. */
	securitySchemes?: Record<string, OpenApiSecurityScheme>;
	/**
	 * Path of the document's route, under the prefix where `openapi()` is
	 * used. By default, the path is `/openapi.json`. With `false`,
	 * `openapi()` adds no route.
	 */
	path?: string | false;
	/**
	 * Chain for the document's route only, such as a guard. The app's other
	 * routes do not run it. `openapi()` requires what the chain requires of
	 * the request context.
	 */
	use?: Chain<any, Requires, any>;
	/**
	 * Converts a schema to JSON Schema, for libraries whose schemas do not
	 * implement Standard JSON Schema. Called first for every schema. When it
	 * returns `undefined`, the schema's own library converts the schema.
	 */
	// An object of any type, and not `JsonSchema`: a library's own type for
	// a JSON Schema is an interface, which has no index signature.
	toJsonSchema?: (schema: StandardSchema<any, any>) => object | undefined;
}

/** Descriptive fields of a route's operation, set by `describe()`. */
export interface OperationWords {
	summary?: string;
	description?: string;
	tags?: readonly string[];
	operationId?: string;
	deprecated?: boolean;
	/**
	 * Security requirements of the route, by the names in the
	 * `securitySchemes` option. `[]` declares that the route requires no
	 * authentication.
	 */
	security?: OpenApiSecurity;
	/** Leaves the route out of the document. */
	hidden?: boolean;
}

/** The route meta entry that `describe()` sets. */
export const operationWords = defineMeta<OperationWords>({}, "openapi");

/**
 * Describes a route's operation in the document. Returns a chain for one
 * route, or for the routes after it. A later `describe()` replaces the
 * fields that it gives.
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
	security?: OpenApiSecurity;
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
	headers?: Record<string, { schema: JsonSchema }>;
	content?: Record<string, { schema?: JsonSchema }>;
}

/** An OpenAPI document, with the fields that this package writes. */
export interface OpenApiDocument {
	openapi: "3.1.0";
	info: OpenApiInfo;
	servers?: readonly { url: string; description?: string }[];
	tags?: readonly { name: string; description?: string }[];
	paths: Record<string, Record<string, OpenApiOperation>>;
	components?: {
		/** Named schemas, each written once. */
		schemas?: Record<string, JsonSchema>;
		securitySchemes?: Record<string, OpenApiSecurityScheme>;
	};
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
 * Returns the OpenAPI document of the routes that an `onRoutesResolved`
 * hook receives. The document is created from what the routes declare:
 * their patterns, the schemas of `schema()` and the body parsers, the
 * responses of `schema({ response })` and `responses()`, the errors that
 * the routes can fail with (`failsWith()` and Bartok's own errors) as the
 * error map's entries declare them, and the fields of `describe()`.
 *
 * Leaves out `all` routes, routes for a method that OpenAPI has no
 * operation for, and routes that a route hook added with `add`. An alias
 * that a route hook added with `alias()` is an operation at its own path,
 * with what its route declares, and without an `operationId` that is its
 * route's.
 *
 * ```ts
 * plugin().onRoutesResolved(({ routes }) => {
 * 	writeFileSync("openapi.json", JSON.stringify(openapiDocument(routes, options)));
 * });
 * ```
 */
export function openapiDocument(
	routes: readonly ResolvedRoute[],
	options: OpenApiOptions,
): OpenApiDocument {
	const paths: OpenApiDocument["paths"] = {};
	const components: Record<string, JsonSchema> = {};
	// Where each component was first written, for the error of two that differ.
	const firstIn: Record<string, string> = {};
	// What each schema was written as: one that many routes have (the body
	// of an error, say) is written once, and is one object in the document
	// wherever it is.
	const done = new Map<object, JsonSchema | undefined>();
	// The route of each operation ID: OpenAPI has an ID once in a document.
	const ids = new Map<string, string>();

	// The operation IDs of the routes that were written out, by pattern. An
	// alias has the words of its route, and cannot have its ID too.
	const written = new Map<string, Set<string>>();
	for (const route of routes) {
		const id = route.generated
			? undefined
			: operationWords.get(route).operationId;
		if (id === undefined) continue;
		const of = written.get(route.pattern);
		if (of) of.add(id);
		else written.set(route.pattern, new Set([id]));
	}

	for (const route of routes) {
		// A route that a hook added is the hook's own, such as the route of
		// this document. An alias is a route of the app under another path.
		if (route.generated && route.aliasOf === undefined) continue;
		if (!METHODS.has(route.method)) continue;
		const words = operationWords.get(route);
		if (words.hidden) continue;

		const where = `${route.method} ${route.pattern}`;
		const jsonSchema = (schema: StandardSchema<any, any>, part: string) => {
			if (done.has(schema)) return done.get(schema);
			let written: JsonSchema | undefined;
			try {
				written = toJsonSchema(schema, options);
			} catch (error) {
				throw new Error(
					`${where}: the schema of ${part} cannot be converted to JSON Schema`,
					{ cause: error },
				);
			}
			const moved =
				written && moveDefinitions(written, components, firstIn, where, part);
			done.set(schema, moved);
			return moved;
		};

		const schemas = routeSchemas.get(route);
		const parameters: OpenApiParameter[] = [];

		// The parameters of the pattern, each with what the schema of the
		// parameters says of it, where it says something.
		const ofParams =
			schemas.params &&
			properties(jsonSchema(schemas.params, "the parameters"), components);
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
			schemas.query &&
			properties(jsonSchema(schemas.query, "the query"), components);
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
		if (
			words.operationId !== undefined &&
			!(
				route.aliasOf !== undefined &&
				written.get(route.aliasOf)?.has(words.operationId)
			)
		) {
			operation.operationId = words.operationId;
		}
		if (words.deprecated) operation.deprecated = true;
		if (words.security !== undefined) {
			for (const alternative of words.security) {
				for (const name of Object.keys(alternative)) {
					if (!Object.hasOwn(options.securitySchemes ?? {}, name)) {
						throw new Error(
							`${where}: "${name}" is not in the securitySchemes option`,
						);
					}
				}
			}
			operation.security = words.security;
		}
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
		// fail with is answered with: what the error map's entry declared, or
		// else what its fallback declared for the error's status, or else
		// the error's own response, which has its status and no body.
		const declared: Record<string, readonly DeclaredResponse[]> = {
			...routeResponses.get(route),
		};
		const add = (status: string | number, response: DeclaredResponse) => {
			const list = declared[status] ?? [];
			if (!list.includes(response)) declared[status] = [...list, response];
		};
		const answered = errorResponses.get(route);
		const byFallback = errorFallbackResponses.get(route);
		for (const [name, own] of Object.entries(routeErrors.get(route))) {
			const entry = answered[name];
			if (entry === undefined) {
				const said = byFallback?.[own];
				if (said === undefined) add(own, {});
				else for (const response of said) add(own, response);
				continue;
			}
			for (const [status, list] of Object.entries(entry)) {
				for (const response of list as readonly DeclaredResponse[]) {
					add(status, response);
				}
			}
		}

		const responses: Record<string, OpenApiResponse> = {};
		for (const [status, list] of Object.entries(declared)) {
			// Of everything that was declared for the status: the first
			// description, each header once, and for each content type every
			// schema that it was declared with, once.
			let description: string | undefined;
			const headers: Record<string, { schema: JsonSchema }> = {};
			const bodies: Record<string, Set<StandardSchema>> = {};
			for (const one of list) {
				description ??= one.description;
				for (const [name, schema] of Object.entries(one.headers ?? {})) {
					headers[name] ??= {
						schema: (schema !== true &&
							jsonSchema(schema, `the header ${name} of the ${status}`)) || {
							type: "string",
						},
					};
				}
				for (const [type, schema] of Object.entries(one.content ?? {})) {
					const schemas = (bodies[type] ??= new Set());
					if (schema !== true) schemas.add(schema);
				}
			}

			const response: OpenApiResponse = {
				description:
					description ?? REASONS[Number(status)] ?? `Status ${status}`,
			};
			if (Object.keys(headers).length > 0) response.headers = headers;
			for (const [type, schemas] of Object.entries(bodies)) {
				const written: JsonSchema[] = [];
				for (const schema of schemas) {
					const one = jsonSchema(schema, `the ${status}`);
					if (one) written.push(one);
				}
				(response.content ??= {})[type] =
					written.length === 0
						? {}
						: {
								schema: written.length === 1 ? written[0]! : { anyOf: written },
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
			const id = operation.operationId;
			if (id !== undefined) {
				const other = ids.get(id);
				if (other !== undefined) {
					throw new Error(
						`${where}: the operationId "${id}" is also that of ${other}. An operationId must be unique in a document`,
					);
				}
				ids.set(id, where);
			}
		} else if (operation.responses) {
			first.responses = { ...operation.responses, ...first.responses };
		}
	}

	const named = Object.keys(components).length > 0;
	return {
		openapi: "3.1.0",
		info: options.info,
		...(options.servers && { servers: options.servers }),
		...(options.tags && { tags: options.tags }),
		paths,
		...((named || options.securitySchemes) && {
			components: {
				...(named && { schemas: components }),
				...(options.securitySchemes && {
					securitySchemes: options.securitySchemes,
				}),
			},
		}),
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
		(options.toJsonSchema?.(schema) as JsonSchema | undefined) ??
		(schema as StandardJsonSchema)["~standard"].jsonSchema?.input({
			target: "draft-2020-12",
		});
	if (written === undefined) return undefined;

	// The document says the dialect once, for every schema in it.
	const rest = { ...written };
	delete rest.$schema;
	return rest;
}

// A reference to one of a schema's own definitions, under either keyword.
const OWN = /^#\/(?:\$defs|definitions)\//;
const COMPONENT = "#/components/schemas/";
// What OpenAPI allows as the name of a component.
const NAME = /^[a-zA-Z0-9._-]+$/;
// The keywords whose value is data, where a `$ref` is no reference.
const DATA = new Set(["const", "default", "enum", "example", "examples"]);
// The keywords whose value has a schema for each name, where a key is a
// name and no keyword.
const BY_NAME = new Set([
	"properties",
	"patternProperties",
	"dependentSchemas",
	"$defs",
	"definitions",
]);

// A library writes a schema that has a name (an `id` in Zod's metadata)
// under the `$defs` of each schema that uses it, with a reference to there.
// Those are the document's components: each is moved there once, and the
// references follow.
function moveDefinitions(
	schema: JsonSchema,
	components: Record<string, JsonSchema>,
	firstIn: Record<string, string>,
	where: string,
	part: string,
): JsonSchema {
	const { $defs, definitions, ...rest } = schema;
	const of = `${where}: the schema of ${part}`;

	for (const own of [$defs, definitions]) {
		if (typeof own !== "object" || own === null) continue;
		for (const [name, definition] of Object.entries(own)) {
			if (!NAME.test(name)) {
				throw new Error(
					`${of} has a schema named "${name}". The name of a component can only have letters, digits, ".", "-" and "_"`,
				);
			}
			const moved = references(definition, of) as JsonSchema;
			const there = components[name];
			if (there === undefined) {
				components[name] = moved;
				firstIn[name] = `${where} (${part})`;
			} else if (!same(there, moved)) {
				throw new Error(
					`${of} has a schema named "${name}" that differs from the "${name}" of ${firstIn[name]}. Give each a name of its own`,
				);
			}
		}
	}

	return references(rest, of) as JsonSchema;
}

// A copy in which the references to a schema's own definitions are
// references to the document's components.
function references(value: unknown, of: string, names = false): unknown {
	if (Array.isArray(value)) return value.map((item) => references(item, of));
	if (typeof value !== "object" || value === null) return value;

	const copy: Record<string, unknown> = {};
	for (const [key, own] of Object.entries(value)) {
		if (names) {
			copy[key] = references(own, of);
		} else if (key === "$ref" && typeof own === "string") {
			// Any other reference into the schema itself ("#", for a schema
			// that contains itself) would be one into the document.
			if (!OWN.test(own) && own.startsWith("#")) {
				throw new Error(
					`${of} has the reference "${own}", which is not valid inside an OpenAPI document. Give the schema a name in its library, so that it becomes a component`,
				);
			}
			copy[key] = own.replace(OWN, COMPONENT);
		} else {
			copy[key] = DATA.has(key) ? own : references(own, of, BY_NAME.has(key));
		}
	}
	return copy;
}

function same(a: unknown, b: unknown): boolean {
	if (a === b) return true;
	if (
		typeof a !== "object" ||
		typeof b !== "object" ||
		a === null ||
		b === null ||
		Array.isArray(a) !== Array.isArray(b)
	) {
		return false;
	}

	const keys = Object.keys(a);
	return (
		keys.length === Object.keys(b).length &&
		keys.every(
			(key) =>
				Object.hasOwn(b, key) &&
				same(
					(a as Record<string, unknown>)[key],
					(b as Record<string, unknown>)[key],
				),
		)
	);
}

function properties(
	schema: JsonSchema | undefined,
	components: Record<string, JsonSchema>,
): { properties: Record<string, JsonSchema>; required: string[] } | undefined {
	// A schema that has a name is a reference to its component.
	const followed = new Set<unknown>();
	while (
		schema !== undefined &&
		typeof schema.$ref === "string" &&
		schema.$ref.startsWith(COMPONENT) &&
		!followed.has(schema)
	) {
		followed.add(schema);
		schema = components[schema.$ref.slice(COMPONENT.length)];
	}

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
 * Creates an OpenAPI document of the routes that come after it, and serves
 * the document at `/openapi.json`:
 *
 * ```ts
 * const app = bartok()
 * 	.use(openapi({ info: { title: "Notes", version: "1.0.0" } }))
 * 	.get("/notes/{id}", schema({ response: { 200: Note } }), getNote);
 * ```
 *
 * The document is created once, when the app's handler is created.
 * Creating the handler throws if a schema cannot be converted to JSON
 * Schema.
 */
export function openapi<Requires extends object = BaseContext>(
	options: OpenApiOptions<Requires>,
) {
	return plugin<Requires>().onRoutesResolved(({ routes, add, prefix }) => {
		const path = options.path ?? "/openapi.json";
		if (path === false) return;

		const body = JSON.stringify(openapiDocument(routes, options));
		const pattern = (prefix === "/" ? "" : prefix) + path;
		const answer = () => {
			const response = new BartokResponse(body);
			response.contentType = "application/json";
			return response;
		};
		if (options.use === undefined) add("GET", pattern, answer);
		else add("GET", pattern, options.use as Chain<any, any, any>, answer);
	});
}
