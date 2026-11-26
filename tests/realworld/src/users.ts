import { bartok, json, parseJson } from "@bartokjs/bartok";
import { requireAuth, signToken } from "./auth.ts";
import type { ConduitContext } from "./context.ts";
import { errors } from "./errors.ts";
import { LoginBody, RegisterBody, UpdateUserBody } from "./schemas.ts";
import { toUser } from "./serialize.ts";

/** Registration, login, and the current user. */
export const users = bartok<ConduitContext>()
	.post("/users", parseJson(RegisterBody), async (ctx) => {
		const row = await ctx.conduit.users.create(ctx.body.user);
		const token = signToken(ctx.jwtSecret, row);
		return json({ user: toUser(row, token) }, { status: 201 });
	})

	.post("/users/login", parseJson(LoginBody), async (ctx) => {
		const { email, password } = ctx.body.user;
		const row = await ctx.conduit.users.findByEmail(email);
		if (!row || row.password !== password) {
			return errors(422, { "email or password": ["is incorrect"] });
		}

		const token = signToken(ctx.jwtSecret, row);
		return json({ user: toUser(row, token) });
	})

	.get("/user", requireAuth, (ctx) => {
		const token = signToken(ctx.jwtSecret, ctx.user);
		return json({ user: toUser(ctx.user, token) });
	})

	.put("/user", requireAuth, parseJson(UpdateUserBody), async (ctx) => {
		const row = await ctx.conduit.users.update(ctx.user.id, ctx.body.user);
		const token = signToken(ctx.jwtSecret, row);
		return json({ user: toUser(row, token) });
	});
