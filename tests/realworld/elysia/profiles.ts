import { Elysia } from "elysia";
import type { ConduitStore } from "../src/conduit.ts";
import { toProfile } from "../src/serialize.ts";
import { errors, notFound } from "./errors.ts";
import type { Load } from "./load.ts";

/** Profiles, and following them. */
export const profiles = (conduit: ConduitStore, load: Load) =>
	new Elysia()
		.use(load)

		.get(
			"/profiles/:username",
			async ({ params, viewer }) => {
				const profile = await conduit.users.profile(
					params.username,
					viewer?.id ?? null,
				);
				if (!profile) return notFound();

				return { profile: toProfile(profile) };
			},
			{ optionalAuth: true },
		)

		.post(
			"/profiles/:username/follow",
			async ({ profile, viewer }) => {
				if (profile.id === viewer.id) {
					return errors(422, { user: ["cannot follow yourself"] });
				}

				await conduit.follows.add(viewer.id, profile.id);
				return { profile: toProfile({ ...profile, following: true }) };
			},
			{ auth: true, profile: true },
		)

		.delete(
			"/profiles/:username/follow",
			async ({ profile, viewer }) => {
				await conduit.follows.remove(viewer.id, profile.id);
				return { profile: toProfile({ ...profile, following: false }) };
			},
			{ auth: true, profile: true },
		);
