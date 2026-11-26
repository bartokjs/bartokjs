import { zValidator } from "@hono/zod-validator";
import type { ValidationTargets } from "hono";
import type { ZodType } from "zod";

// The parts of a request by the names that the API's errors use.
const PARTS: Partial<Record<keyof ValidationTargets, string>> = {
	json: "body",
	query: "query",
	param: "params",
};

/**
 * Checks a part of the request against a schema, as `zValidator` does, and
 * answers what does not fit in the envelope of the RealWorld API, with a
 * 422: `{ errors: { field: ["message", ...] } }`.
 */
export const validate = <
	Target extends keyof ValidationTargets,
	Schema extends ZodType,
>(
	target: Target,
	schema: Schema,
) =>
	zValidator(target, schema, (result, c) => {
		if (result.success) return;

		const fields: Record<string, string[]> = {};
		for (const issue of result.error.issues) {
			// The last key on the way to what is wrong, or the part of the
			// request.
			const field = String(issue.path.at(-1) ?? PARTS[target] ?? target);
			(fields[field] ??= []).push(issue.message);
		}

		return c.json({ errors: fields }, 422);
	});
