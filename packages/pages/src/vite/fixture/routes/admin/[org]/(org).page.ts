import { h } from "preact";
import { loaded } from "../../../../../index.ts";
import type { Levels } from "../../../routes.gen.ts";

type Level = Levels["admin/[org]/(org).page"];

export function serverLoad({ params, locals }: Level["serverLoad"]) {
	return loaded(
		{
			owner: locals.org.owner,
			region: locals.org.region,
			since: new Date(0),
		},
		{ common: { title: `Org ${params.org}` } },
	);
}

// A function: from the props of the component, and the parameters.
export const head: Level["head"] = (props, { params }) => ({
	title: `${props.title} (${params.org}, ${props.region})`,
});

export default function OrgPage(props: Level["props"]) {
	return h(
		"main",
		null,
		`${props.orgName} of ${props.owner} in ${props.region}, ${props.since.getTime()}`,
	);
}
