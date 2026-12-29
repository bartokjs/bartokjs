import { chain } from "bartokjs";
import { h } from "preact";
import type { Levels } from "../../../../routes.gen.ts";

type Level = Levels["admin/[org]/members/[id].page"];

// A page with hooks of its own, which run after those of its layouts.
export const serverHooks = chain<Level["outside"]>().derive("stamp", (ctx) => {
	void [ctx.params.org, ctx.params.id, ctx.locals.org.id, ctx.region];
	return "stamped";
});

export function serverLoad(ctx: Level["ctx"]) {
	return {
		member: `${ctx.params.org}/${ctx.params.id}`,
		stamp: ctx.stamp,
		by: ctx.locals.user.name,
		at: ctx.locals.org.site,
	};
}

export default function MemberPage(props: Level["props"]) {
	return h(
		"main",
		null,
		`${props.member} ${props.stamp} by ${props.by} at ${props.at}`,
	);
}
