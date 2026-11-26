import { Hono } from "hono";
import { toProfile } from "../src/serialize.ts";
import { optionalAuth, requireAuth } from "./auth.ts";
import type { Env } from "./env.ts";
import { loadProfile } from "./load.ts";

/** Profiles, and following them. */
export const profiles = new Hono<Env>()
	.get("/profiles/:username", optionalAuth, async (c) => {
		const profile = await c.var.conduit.users.profile(
			c.req.param("username"),
			c.var.viewer?.id ?? null,
		);
		if (!profile) return c.notFound();

		return c.json({ profile: toProfile(profile) }, 200);
	})

	.post("/profiles/:username/follow", requireAuth, loadProfile, async (c) => {
		const { profile, viewer } = c.var;
		if (profile.id === viewer.id) {
			return c.json({ errors: { user: ["cannot follow yourself"] } }, 422);
		}

		await c.var.conduit.follows.add(viewer.id, profile.id);
		return c.json({ profile: toProfile({ ...profile, following: true }) }, 200);
	})

	.delete("/profiles/:username/follow", requireAuth, loadProfile, async (c) => {
		const { profile, viewer } = c.var;
		await c.var.conduit.follows.remove(viewer.id, profile.id);
		return c.json(
			{ profile: toProfile({ ...profile, following: false }) },
			200,
		);
	});
