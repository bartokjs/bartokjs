import type { FastifyError } from "fastify";
import fp from "fastify-plugin";
import { UniqueViolation } from "../src/conduit.ts";

/**
 * The errors that Fastify and the store raise, in the envelope of the
 * RealWorld API: `{ errors: { field: ["message", ...] } }`.
 *
 * The errors of single routes (a wrong password) are answered by the routes
 * themselves.
 */
export const errors = fp((fastify, _options, done) => {
	fastify.setErrorHandler<FastifyError | UniqueViolation>(
		(error, request, reply) => {
			if (error instanceof UniqueViolation) {
				return reply.code(422).send({
					errors: Object.fromEntries(
						error.fields.map((field) => [field, ["is already taken"]]),
					),
				});
			}

			// A part of the request did not fit its schema.
			if (error.validation) {
				const part = error.validationContext ?? "body";
				const fields: Record<string, string[]> = {};
				for (const issue of error.validation) {
					// The last key on the way to what is wrong. A missing
					// property is reported at the object that lacks it.
					const field =
						issue.keyword === "required"
							? String(issue.params.missingProperty)
							: issue.instancePath.split("/").at(-1) || part;
					(fields[field] ??= []).push(issue.message ?? "is invalid");
				}
				return reply.code(422).send({ errors: fields });
			}

			// Fastify's own: a body that is not JSON, is too large, and so on.
			const status = error.statusCode ?? 500;
			if (status < 500) {
				return reply.code(status).send({ errors: { body: [error.message] } });
			}

			request.log.error(error);
			return reply.code(500).send();
		},
	);

	// No such route; and no such article, user or comment, where a route
	// calls `reply.callNotFound()`.
	fastify.setNotFoundHandler((_request, reply) => reply.code(404).send());

	done();
});
