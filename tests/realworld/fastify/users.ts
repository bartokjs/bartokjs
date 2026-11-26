import type { FastifyPluginCallbackTypebox } from "@fastify/type-provider-typebox";
import { toUser } from "../src/serialize.ts";
import {
	Errors,
	LoginBody,
	RegisterBody,
	UpdateUserBody,
	UserResponse,
} from "./schemas.ts";

/** Registration, login, and the current user. */
export const users: FastifyPluginCallbackTypebox = (
	fastify,
	_options,
	done,
) => {
	const { conduit } = fastify;

	fastify.post(
		"/users",
		{ schema: { body: RegisterBody, response: { 201: UserResponse } } },
		async (request, reply) => {
			const row = await conduit.users.create(request.body.user);
			return reply
				.code(201)
				.send({ user: toUser(row, fastify.signToken(row)) });
		},
	);

	fastify.post(
		"/users/login",
		{
			schema: {
				body: LoginBody,
				response: { 200: UserResponse, 422: Errors },
			},
		},
		async (request, reply) => {
			const { email, password } = request.body.user;
			const row = await conduit.users.findByEmail(email);
			if (!row || row.password !== password) {
				return reply
					.code(422)
					.send({ errors: { "email or password": ["is incorrect"] } });
			}

			return { user: toUser(row, fastify.signToken(row)) };
		},
	);

	fastify.get(
		"/user",
		{
			onRequest: fastify.authenticate,
			schema: { response: { 200: UserResponse } },
		},
		async (request) => {
			const viewer = request.viewer!;
			return { user: toUser(viewer, fastify.signToken(viewer)) };
		},
	);

	fastify.put(
		"/user",
		{
			onRequest: fastify.authenticate,
			schema: { body: UpdateUserBody, response: { 200: UserResponse } },
		},
		async (request) => {
			const { image, ...patch } = request.body.user;
			const row = await conduit.users.update(request.viewer!.id, {
				...patch,
				image: image === "" ? undefined : image,
			});

			return { user: toUser(row, fastify.signToken(row)) };
		},
	);

	done();
};
