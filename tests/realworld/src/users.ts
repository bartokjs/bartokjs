import { bartok, json, parseJson, schema } from "@bartokjs/bartok";
import { requireAuth, signToken } from "./auth.ts";
import type { ConduitContext } from "./context.ts";
import { errors } from "./errors.ts";
import { LoginBody, RegisterBody, UpdateUserBody } from "./schemas.ts";
import { toUser } from "./serialize.ts";

/** Registration, login, and the current user. */
export const users = bartok<ConduitContext>()
	.post(
		"/api/users",
		parseJson(),
		schema({ body: RegisterBody }),
		async (ctx) => {
			const row = ctx.conduit.users.create(ctx.body.user);
			const token = await signToken(ctx.jwtSecret, row);
			return json({ user: toUser(row, token) }, { status: 201 });
		},
	)

	.post(
		"/api/users/login",
		parseJson(),
		schema({ body: LoginBody }),
		async (ctx) => {
			const { email, password } = ctx.body.user;
			const row = ctx.conduit.users.findByEmail(email);
			if (!row || row.password !== password) {
				return errors(422, { "email or password": ["is incorrect"] });
			}

			const token = await signToken(ctx.jwtSecret, row);
			return json({ user: toUser(row, token) });
		},
	)

	.get("/api/user", requireAuth, async (ctx) => {
		const token = await signToken(ctx.jwtSecret, ctx.user);
		return json({ user: toUser(ctx.user, token) });
	})

	.put(
		"/api/user",
		requireAuth,
		parseJson(),
		schema({ body: UpdateUserBody }),
		async (ctx) => {
			const row = ctx.conduit.users.update(ctx.user.id, ctx.body.user);
			const token = await signToken(ctx.jwtSecret, row);
			return json({ user: toUser(row, token) });
		},
	);
