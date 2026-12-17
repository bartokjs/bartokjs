import { chain } from "@bartokjs/bartok";
import { h, type ComponentChildren } from "preact";
import { redirect } from "../../../../../index.ts";
import type { Levels } from "../../../routes.gen.ts";

type Level = Levels["admin/[org]/layout"];

export const serverHooks = chain().derive("region", () => "eu");

// It has the hooks of its own level and of those outside, the `locals` of
// the before-load outside, and the parameter of its folder.
export function serverBeforeLoad(ctx: Level["before"]) {
	if (ctx.params.org === "gone") return redirect("/");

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
