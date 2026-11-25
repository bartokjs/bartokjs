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
			onRequest: [fastify.authenticateOptionally, fastify.loadProfile],
			schema: { params: UsernameParams, response: { 200: ProfileResponse } },
		},
		async (request) => ({
			profile: toProfile(conduit, request.profile!, request.viewer),
		}),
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

			conduit.follows.add(viewer.id, target.id);
			return { profile: toProfile(conduit, target, viewer) };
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
			conduit.follows.remove(viewer.id, target.id);
			return { profile: toProfile(conduit, target, viewer) };
		},
	);

	done();
};
