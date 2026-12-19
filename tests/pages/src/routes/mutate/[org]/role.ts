import { serverQuery } from "@bartokjs/pages";
import type { Levels } from "../../../routes.react.gen.ts";

// Behind the layout of this folder, with what its before-load found.
export const role = serverQuery(
	(ctx: Levels["mutate/[org]/layout"]["ctx"]) => ({
		org: ctx.params.org,
		role: ctx.locals.role,
	}),
);
