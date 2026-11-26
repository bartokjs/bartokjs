import { Hono } from "hono";
import { toUser } from "../src/serialize.ts";
import { requireAuth, signToken } from "./auth.ts";
import type { Env } from "./env.ts";
import { LoginBody, RegisterBody, UpdateUserBody } from "./schemas.ts";
import { validate } from "./validate.ts";

/** Registration, login, and the current user. */
export const users = new Hono<Env>()
	.post("/users", validate("json", RegisterBody), async (c) => {
		const row = await c.var.conduit.users.create(c.req.valid("json").user);
		const token = await signToken(c.var.jwtSecret, row);
		return c.json({ user: toUser(row, token) }, 201);
	})

	.post("/users/login", validate("json", LoginBody), async (c) => {
		const { email, password } = c.req.valid("json").user;
		const row = await c.var.conduit.users.findByEmail(email);
		if (!row || row.password !== password) {
			return c.json({ errors: { "email or password": ["is incorrect"] } }, 422);
		}

		const token = await signToken(c.var.jwtSecret, row);
		return c.json({ user: toUser(row, token) }, 200);
	})

	.get("/user", requireAuth, async (c) => {
		const { viewer } = c.var;
		const token = await signToken(c.var.jwtSecret, viewer);
		return c.json({ user: toUser(viewer, token) }, 200);
	})

	.put("/user", requireAuth, validate("json", UpdateUserBody), async (c) => {
		const row = await c.var.conduit.users.update(
			c.var.viewer.id,
			c.req.valid("json").user,
		);
		const token = await signToken(c.var.jwtSecret, row);
		return c.json({ user: toUser(row, token) }, 200);
	});
