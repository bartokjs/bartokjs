import { chain } from "bartokjs";
import { h } from "preact";
import type { Levels } from "../../../../routes.gen.ts";

type Level = Levels["admin/[org]/members/[id].page"];

// A page with hooks of its own, which run after those of its layouts.
export const serverHooks = chain<Level["outside"]>().derive("stamp", (ctx) => {
	void [ctx.params.org, ctx.params.id, ctx.region];
	return "stamped";
});

export function serverLoad({ ctx, params, locals }: Level["serverLoad"]) {
	return {
		member: `${params.org}/${params.id}`,
		stamp: ctx.stamp,
		by: locals.user.name,
		at: locals.org.site,
	};
}

export default function MemberPage(props: Level["props"]) {
	return h(
		"main",
		null,
		`${props.member} ${props.stamp} by ${props.by} at ${props.at}`,
	);
}
