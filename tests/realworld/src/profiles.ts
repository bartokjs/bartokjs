import { bartok, json } from "@bartokjs/bartok";
import { optionalAuth, requireAuth } from "./auth.ts";
import type { ConduitContext } from "./context.ts";
import { errors } from "./errors.ts";
import { loadProfile } from "./load.ts";
import { toProfile } from "./serialize.ts";

/** Profiles, and following them. */
export const profiles = bartok<ConduitContext>()
	.get("/profiles/{username}", optionalAuth, loadProfile, (ctx) =>
		json({ profile: toProfile(ctx.conduit, ctx.profile, ctx.user) }),
	)

	.post("/profiles/{username}/follow", requireAuth, loadProfile, (ctx) => {
		const { profile, user } = ctx;
		if (profile.id === user.id) {
			return errors(422, { user: ["cannot follow yourself"] });
		}

		ctx.conduit.follows.add(user.id, profile.id);
		return json({ profile: toProfile(ctx.conduit, profile, user) });
	})

	.delete("/profiles/{username}/follow", requireAuth, loadProfile, (ctx) => {
		const { profile, user } = ctx;
		ctx.conduit.follows.remove(user.id, profile.id);
		return json({ profile: toProfile(ctx.conduit, profile, user) });
	});
