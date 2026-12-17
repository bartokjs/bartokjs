import { h } from "preact";
import { loaded } from "../../../../../index.ts";
import type { Levels } from "../../../routes.gen.ts";

type Level = Levels["admin/[org]/(org).page"];

export function serverLoad(ctx: Level["ctx"]) {
	return loaded(
		{
			owner: ctx.locals.org.owner,
			region: ctx.locals.org.region,
			since: new Date(0),
		},
		{ common: { title: `Org ${ctx.params.org}` } },
	);
}

export default function OrgPage(props: Level["props"]) {
	return h(
		"main",
		null,
		`${props.orgName} of ${props.owner} in ${props.region}, ${props.since.getTime()}`,
	);
}
