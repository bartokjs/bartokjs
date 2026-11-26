import { bartok, json } from "@bartokjs/bartok";
import { optionalAuth, requireAuth } from "./auth.ts";
import type { ConduitContext } from "./context.ts";
import { errors, notFound } from "./errors.ts";
import { loadProfile } from "./load.ts";
import { toProfile } from "./serialize.ts";

/** Profiles, and following them. */
export const profiles = bartok<ConduitContext>()
	.get("/profiles/{username}", optionalAuth, async (ctx) => {
		const profile = await ctx.conduit.users.profile(
			ctx.params.username,
			ctx.user?.id ?? null,
		);

		return profile ? json({ profile: toProfile(profile) }) : notFound();
	})

	.post(
		"/profiles/{username}/follow",
		requireAuth,
		loadProfile,
		async (ctx) => {
			const { profile, user } = ctx;
			if (profile.id === user.id) {
				return errors(422, { user: ["cannot follow yourself"] });
			}

			await ctx.conduit.follows.add(user.id, profile.id);
			return json({ profile: toProfile({ ...profile, following: true }) });
		},
	)

	.delete(
		"/profiles/{username}/follow",
		requireAuth,
		loadProfile,
		async (ctx) => {
			const { profile, user } = ctx;
			await ctx.conduit.follows.remove(user.id, profile.id);
			return json({ profile: toProfile({ ...profile, following: false }) });
		},
	);
