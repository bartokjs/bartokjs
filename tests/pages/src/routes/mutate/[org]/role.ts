import { serverQuery } from "@bartokjs/pages";
import type { Levels } from "../../../routes.react.gen.ts";

// Behind the layout of this folder, with what its hook found. It has
// an ID of its own, as a function that was moved keeps the one it had.
export const role = serverQuery(
	(ctx: Levels["mutate/[org]/layout"]["ctx"]) => ({
		org: ctx.params.org,
		role: ctx.role,
	}),
	{ id: "org-role" },
);
