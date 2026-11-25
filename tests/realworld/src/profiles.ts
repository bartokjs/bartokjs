import { bartok, json } from "@bartokjs/bartok";
import { optionalAuth, requireAuth } from "./auth.ts";
import type { ConduitContext } from "./context.ts";
import { errors, notFound } from "./errors.ts";
import { toProfile } from "./serialize.ts";

/** Profiles, and following them. */
export const profiles = bartok<ConduitContext>()
	.get("/api/profiles/{username}", optionalAuth, (ctx) => {
		const target = ctx.conduit.users.findByUsername(ctx.params.username);
		if (!target) return notFound();
		return json({ profile: toProfile(ctx.conduit, target, ctx.user) });
	})

	.post("/api/profiles/{username}/follow", requireAuth, (ctx) => {
		const target = ctx.conduit.users.findByUsername(ctx.params.username);
		if (!target) return notFound();
		if (target.id === ctx.user.id) {
			return errors(422, { user: ["cannot follow yourself"] });
		}

		ctx.conduit.follows.add(ctx.user.id, target.id);
		return json({ profile: toProfile(ctx.conduit, target, ctx.user) });
	})

	.delete("/api/profiles/{username}/follow", requireAuth, (ctx) => {
		const target = ctx.conduit.users.findByUsername(ctx.params.username);
		if (!target) return notFound();

		ctx.conduit.follows.remove(ctx.user.id, target.id);
		return json({ profile: toProfile(ctx.conduit, target, ctx.user) });
	});
