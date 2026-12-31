import { h } from "preact";
import { loaded } from "../../../index.ts";
import type { Levels } from "../routes.gen.ts";

type Level = Levels["[...rest].page"];

export function serverLoad({ ctx, params, services }: Level["serverLoad"]) {
	return loaded(
		{ rest: params.rest, site: ctx.site },
		// What the app had before the pages is in the context of a level.
		{
			status: 404,
			headers: {
				"x-for-tenant": ctx.tenant,
				// A plugin's service, and the app's own in the place of the
				// plugin's of the same name.
				"x-services": `${services.stamp}, ${services.tenant.name}`,
			},
		},
	);
}

export default function NotFound(props: Level["props"]) {
	return h("main", null, `nothing at ${props.rest} of ${props.site}`);
}
