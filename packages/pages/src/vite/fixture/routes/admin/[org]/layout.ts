import { chain, NO_MATCH, rewrite } from "bartokjs";
import { h, type ComponentChildren } from "preact";
import { redirect } from "../../../../../index.ts";
import type { Levels } from "../../../routes.gen.ts";

type Level = Levels["admin/[org]/layout"];

// A level's hooks start from the context outside the level: the hooks of
// the layouts outside, what the app has before its pages, and the
// parameter of the level's own folder. What a before-load returned is no
// part of the context.
export const serverHooks = chain<Level["outside"]>().derive("region", (ctx) => {
	void [ctx.params.org, ctx.site, ctx.tenant];
	return "eu";
});

// It has the context after the hooks of its own level and of those
// outside, the `locals` of the before-load outside, and the parameter of
// its folder.
export function serverBeforeLoad({
	ctx,
	params,
	locals,
}: Level["serverBeforeLoad"]) {
	if (params.org === "gone") return redirect("/");
	// The page of another path answers in this one's place, and then the
	// page that has the rest of the paths.
	if (params.org === "moved") return rewrite("/");
	if (params.org === "none") return NO_MATCH;

	return {
		org: {
			id: params.org,
			owner: locals.user.name,
			region: ctx.region,
			site: ctx.site,
		},
	};
}

export function serverLoad({ locals }: Level["serverLoad"]) {
	return { orgName: locals.org.id.toUpperCase() };
}

export default function Org(
	props: Level["props"] & { children: ComponentChildren },
) {
	return h("section", { id: "org" }, props.orgName, props.children);
}
