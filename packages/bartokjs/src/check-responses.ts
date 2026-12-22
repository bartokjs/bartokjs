import type { Awaitable, ResolvedRoute } from "./composer.ts";
import {
	errorResponses,
	routeErrors,
	routeResponses,
	type DeclaredResponse,
} from "./declared.ts";
import { chain, type Chain } from "./http.ts";
import type { BaseContext } from "./request.ts";
import { JsonResponse, type TypedResponse } from "./response.ts";
import type { SchemaIssue, StandardSchema } from "./schema.ts";

/** A response that is not what was declared for its route. */
export interface ResponseMismatch {
	/** The route's method, empty for a route for every method. */
	readonly method: string;
	/** The route's pattern. */
	readonly pattern: string;
	readonly status: number;
	/** The response's content type, with its parameters. */
	readonly contentType: string | undefined;
	/**
	 * What each schema that was declared for the status and the content
	 * type found wrong with the body. Empty when the content type is not
	 * among the declared ones.
	 */
	readonly issues: readonly SchemaIssue[];
}

/** Thrown by {@link checkResponses} for a response that was not declared. */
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

/** The options of {@link checkResponses}. */
export interface CheckResponsesOptions {
	/**
	 * Sends what the schema returns in the place of a JSON response's body.
	 * With a schema that drops the keys that it does not have, as an object
	 * of Zod does, a field that was not declared is not sent. With a schema
	 * that transforms, what is sent is not what the schema was declared to
	 * take. `false` unless given.
	 */
	sendOutput?: boolean;
	/**
	 * Called for a response that is not what was declared, in place of
	 * throwing. The response is sent as it is.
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

	// An error that no entry declares a response for is answered with what
	// nothing here knows of: an empty response, or what an entry makes.
	const failures = routeErrors.get(route);
	for (const name of Object.keys(failures)) {
		if (answered[name] === undefined) bodies[failures[name]!] = undefined;
	}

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
 * Checks the typed responses of the routes after it against what the
 * routes declare, with `schema({ response })` and `responses()`: a body
 * against the schemas that are declared for its status and its content
 * type. Throws a {@link ResponseMismatchError} for a body that no schema
 * takes, and for a content type that is not among the declared ones, which
 * is an unhandled error: a 500.
 *
 * ```ts
 * const app = bartok()
 * 	.use(checkResponses())
 * 	.get("/notes/{id}", schema({ response: { 200: Note } }), getNote);
 * ```
 *
 * Not checked: a status that nothing declares, a status that is declared
 * without a body, the status of an error by name whose entry of the error
 * map declares nothing, and a response without a type (a file, a stream).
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
