import type { FastifyPluginCallbackTypebox } from "@fastify/type-provider-typebox";
import { toProfile } from "../src/serialize.ts";
import { Errors, ProfileResponse, UsernameParams } from "./schemas.ts";

/** Profiles, and following them. */
export const profiles: FastifyPluginCallbackTypebox = (
	fastify,
	_options,
	done,
) => {
	const { conduit } = fastify;

	fastify.get(
		"/profiles/:username",
		{
			onRequest: fastify.authenticateOptionally,
			schema: { params: UsernameParams, response: { 200: ProfileResponse } },
		},
		async (request, reply) => {
			const profile = await conduit.users.profile(
				request.params.username,
				request.viewer?.id ?? null,
			);
			if (!profile) return reply.callNotFound();

			return { profile: toProfile(profile) };
		},
	);

	fastify.post(
		"/profiles/:username/follow",
		{
			onRequest: [fastify.authenticate, fastify.loadProfile],
			schema: {
				params: UsernameParams,
				response: { 200: ProfileResponse, 422: Errors },
			},
		},
		async (request, reply) => {
			const viewer = request.viewer!;
			const target = request.profile!;
			if (target.id === viewer.id) {
				return reply
					.code(422)
					.send({ errors: { user: ["cannot follow yourself"] } });
			}

			await conduit.follows.add(viewer.id, target.id);
			return { profile: toProfile({ ...target, following: true }) };
		},
	);

	fastify.delete(
		"/profiles/:username/follow",
		{
			onRequest: [fastify.authenticate, fastify.loadProfile],
			schema: { params: UsernameParams, response: { 200: ProfileResponse } },
		},
		async (request) => {
			const viewer = request.viewer!;
			const target = request.profile!;
			await conduit.follows.remove(viewer.id, target.id);
			return { profile: toProfile({ ...target, following: false }) };
		},
	);

	done();
};
