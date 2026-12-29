import { chain, NO_MATCH, rewrite } from "bartokjs";
import { h, type ComponentChildren } from "preact";
import { redirect } from "../../../../../index.ts";
import type { Levels } from "../../../routes.gen.ts";

type Level = Levels["admin/[org]/layout"];

// A level's hooks start from the context outside the level: the hooks and
// the `locals` of the layouts outside, what the app has before its pages,
// and the parameter of the level's own folder.
export const serverHooks = chain<Level["outside"]>().derive("region", (ctx) => {
	void [ctx.params.org, ctx.locals.user.name, ctx.site, ctx.tenant];
	return "eu";
});

// It has the hooks of its own level and of those outside, the `locals` of
// the before-load outside, and the parameter of its folder.
export function serverBeforeLoad(ctx: Level["before"]) {
	if (ctx.params.org === "gone") return redirect("/");
	// The page of another path answers in this one's place, and then the
	// page that has the rest of the paths.
	if (ctx.params.org === "moved") return rewrite("/");
	if (ctx.params.org === "none") return NO_MATCH;

	return {
		org: {
			id: ctx.params.org,
			owner: ctx.locals.user.name,
			region: ctx.region,
			site: ctx.site,
		},
	};
}

export function serverLoad(ctx: Level["ctx"]) {
	return { orgName: ctx.locals.org.id.toUpperCase() };
}

export default function Org(
	props: Level["props"] & { children: ComponentChildren },
) {
	return h("section", { id: "org" }, props.orgName, props.children);
}
