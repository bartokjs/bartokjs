import type { Awaitable, ResolvedRoute } from "./composer.ts";
import {
	errorFallbackResponses,
	errorResponses,
	routeErrors,
	routeResponses,
	type DeclaredResponse,
} from "./declared.ts";
import { chain, type Chain } from "./http.ts";
import type { BaseContext } from "./request.ts";
import { JsonResponse, type TypedResponse } from "./response.ts";
import type { SchemaIssue, StandardSchema } from "./schema.ts";

/** A response that does not match its route's declaration. */
export interface ResponseMismatch {
	/** The route's method. Empty for an `all` route. */
	readonly method: string;
	/** The route's pattern. */
	readonly pattern: string;
	readonly status: number;
	/** The response's content type, with its parameters. */
	readonly contentType: string | undefined;
	/**
	 * Issues that the schemas declared for the status and the content type
	 * report for the body. Empty when the content type is not declared.
	 */
	readonly issues: readonly SchemaIssue[];
}

/**
 * Error that {@link checkResponses} throws for a response that does not
 * match its declaration.
 */
export class ResponseMismatchError extends Error {
	override name = "ResponseMismatchError";
	readonly mismatch: ResponseMismatch;

	constructor(mismatch: ResponseMismatch) {
		const { issues } = mismatch;
		const where = `${mismatch.method || "ALL"} ${mismatch.pattern}: the ${String(mismatch.status)} response`;
		const first = issues[0];
		super(
			first === undefined
				? `${where} has the content type ${String(mismatch.contentType)}, which is not declared`
				: `${where} is not what is declared: ${at(first)}${first.message}${
						issues.length > 1 ? ` (and ${String(issues.length - 1)} more)` : ""
					}`,
		);
		this.mismatch = mismatch;
	}
}

function at(issue: SchemaIssue): string {
	if (!issue.path?.length) return "";
	return `${issue.path
		.map((key) => String(typeof key === "object" ? key.key : key))
		.join(".")}: `;
}

/** Options of {@link checkResponses}. */
export interface CheckResponsesOptions {
	/**
	 * Sends the schema's output in place of a JSON response's body. With a
	 * schema that drops unknown keys, as a Zod object does, a field that is
	 * not declared is not sent. With a schema that transforms its input, the
	 * response body is the transformed value, which the declaration does not
	 * describe. Defaults to `false`.
	 */
	sendOutput?: boolean;
	/**
	 * Called in place of throwing, for a response that does not match its
	 * declaration. The response is sent unchanged.
	 */
	onMismatch?: (mismatch: ResponseMismatch, ctx: BaseContext) => void;
}

// What a route's responses of one status are checked with: the bodies that
// were declared for the status, each with its media type. `undefined` for a
// status that is not checked.
type Bodies = readonly (readonly [string, StandardSchema<any, any> | true])[];

function bodiesOf(route: ResolvedRoute): Record<number, Bodies | undefined> {
	const declared: Record<number, DeclaredResponse[]> = {};
	const add = (by: Readonly<Record<number, readonly DeclaredResponse[]>>) => {
		for (const status of Object.keys(by)) {
			(declared[Number(status)] ??= []).push(...by[Number(status)]!);
		}
	};
	add(routeResponses.get(route));
	// What an error map's entry declared is what the route answers with for
	// its error, with any status that the entry has.
	const answered = errorResponses.get(route);
	for (const name of Object.keys(answered)) add(answered[name]!);
	// What the error map's fallback declared for a status is what the route
	// answers with for its errors of that status which have no such entry.
	const byFallback = errorFallbackResponses.get(route);
	const failures = routeErrors.get(route);
	const unknown: number[] = [];
	for (const name of Object.keys(failures)) {
		if (answered[name] !== undefined) continue;
		const status = failures[name]!;
		const said = byFallback?.[status];
		if (said === undefined) unknown.push(status);
		else add({ [status]: said });
	}

	const bodies: Record<number, Bodies | undefined> = {};
	for (const status of Object.keys(declared)) {
		const list = declared[Number(status)]!;
		// A declaration without a body is for any body.
		if (list.some((one) => one.content === undefined)) continue;
		bodies[Number(status)] = list.flatMap((one) =>
			Object.entries(one.content!).map(
				([type, schema]) => [type.toLowerCase(), schema] as const,
			),
		);
	}

	// An error that nothing declares a response for is answered with what
	// nothing here knows of: an empty response, or what an entry or a
	// fallback makes.
	for (const status of unknown) bodies[status] = undefined;

	return bodies;
}

function covers(declared: string, type: string): boolean {
	if (declared === type || declared === "*/*") return true;
	if (declared.endsWith("/*")) {
		return type.startsWith(declared.slice(0, -1));
	}
	// A schema alone is for any type of JSON, and is there as this one.
	return declared === "application/json" && type.endsWith("+json");
}

type Checked = { value: unknown } | { issues: SchemaIssue[] };

// The first of the schemas that takes the body, or what each found wrong.
// A promise only when a schema returns one.
function check(
	schemas: readonly StandardSchema<any, any>[],
	body: unknown,
	from: number,
	issues: SchemaIssue[],
): Awaitable<Checked> {
	for (let index = from; index < schemas.length; index++) {
		const result = schemas[index]!["~standard"].validate(body);
		if (typeof (result as { then?: unknown }).then === "function") {
			return Promise.resolve(result).then((resolved) => {
				if (resolved.issues === undefined) return { value: resolved.value };
				issues.push(...resolved.issues);
				return check(schemas, body, index + 1, issues);
			});
		}

		const settled = result as Awaited<typeof result>;
		if (settled.issues === undefined) return { value: settled.value };
		issues.push(...settled.issues);
	}
	return { issues };
}

/**
 * Validates the typed responses of the routes that come after it against
 * the routes' declarations, from `schema({ response })` and `responses()`.
 * Validates a body with the schemas that are declared for its status and
 * content type. Throws a {@link ResponseMismatchError} when no schema
 * accepts the body, or when the content type is not declared. The error is
 * an unhandled error, so the client gets a 500.
 *
 * ```ts
 * const app = bartok()
 * 	.use(checkResponses())
 * 	.get("/notes/{id}", schema({ response: { 200: Note } }), getNote);
 * ```
 *
 * Does not validate a status that nothing declares, a status that is
 * declared without a body, the status of an error by name whose error map
 * entry declares no response, or a response that is not typed (a file, a
 * stream).
 */
export function checkResponses(
	options: CheckResponsesOptions = {},
): Chain<{}, BaseContext> {
	const { sendOutput = false, onMismatch } = options;
	const byRoute = new WeakMap<
		ResolvedRoute,
		Record<number, Bodies | undefined>
	>();

	return chain().afterHandler((response, ctx): Awaitable<void> => {
		const route = (ctx as { route?: ResolvedRoute }).route;
		if (route === undefined) return;

		let bodies = byRoute.get(route);
		if (bodies === undefined) byRoute.set(route, (bodies = bodiesOf(route)));
		const declared = bodies[response.status];
		if (declared === undefined) return;

		const type = response.contentType?.split(";", 1)[0]!.trim().toLowerCase();
		const schemas: StandardSchema<any, any>[] = [];
		let found = false;
		for (const [of, schema] of declared) {
			if (type === undefined || !covers(of, type)) continue;
			// A body that was declared without a schema is any body.
			if (schema === true) return;
			found = true;
			schemas.push(schema);
		}

		const settle = (checked: Checked): void => {
			if ("value" in checked) {
				if (sendOutput && response instanceof JsonResponse) {
					response.typedBody = checked.value;
				}
				return;
			}

			const mismatch: ResponseMismatch = {
				method: route.method,
				pattern: route.pattern,
				status: response.status,
				contentType: response.contentType,
				issues: checked.issues,
			};
			if (onMismatch === undefined) throw new ResponseMismatchError(mismatch);
			onMismatch(mismatch, ctx);
		};

		if (!found) return settle({ issues: [] });
		const checked = check(
			schemas,
			(response as TypedResponse).typedBody,
			0,
			[],
		);
		return typeof (checked as { then?: unknown }).then === "function"
			? (checked as Promise<Checked>).then(settle)
			: settle(checked as Checked);
	});
}
