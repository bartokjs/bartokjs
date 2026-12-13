import { Elysia } from "elysia";
import type { ConduitStore } from "../src/conduit.ts";
import { toUser } from "../src/serialize.ts";
import { signToken } from "./auth.ts";
import { errors } from "./errors.ts";
import type { Load } from "./load.ts";
import { LoginBody, RegisterBody, UpdateUserBody } from "./schemas.ts";

/** Registration, login, and the current user. */
export const users = (conduit: ConduitStore, load: Load) =>
	new Elysia()
		.use(load)

		.post(
			"/users",
			async ({ body, jwt, status }) => {
				const row = await conduit.users.create(body.user);
				return status(201, { user: toUser(row, await signToken(jwt, row)) });
			},
			{ body: RegisterBody },
		)

		.post(
			"/users/login",
			async ({ body, jwt }) => {
				const { email, password } = body.user;
				const row = await conduit.users.findByEmail(email);
				if (!row || row.password !== password) {
					return errors(422, { "email or password": ["is incorrect"] });
				}

				return { user: toUser(row, await signToken(jwt, row)) };
			},
			{ body: LoginBody },
		)

		.get(
			"/user",
			async ({ viewer, jwt }) => ({
				user: toUser(viewer, await signToken(jwt, viewer)),
			}),
			{ auth: true },
		)

		.put(
			"/user",
			async ({ body, viewer, jwt }) => {
				const { image, ...patch } = body.user;
				const row = await conduit.users.update(viewer.id, {
					...patch,
					image: image === "" ? undefined : image,
				});

				return { user: toUser(row, await signToken(jwt, row)) };
			},
			{ auth: true, body: UpdateUserBody },
		);
