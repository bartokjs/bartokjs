import { h } from "preact";
import { loaded } from "../../../index.ts";
import type { Levels } from "../routes.gen.ts";

type Level = Levels["[...rest].page"];

export function serverLoad({ ctx, params }: Level["serverLoad"]) {
	return loaded(
		{ rest: params.rest, site: ctx.site },
		// What the app had before the pages is in the context of a level.
		{ status: 404, headers: { "x-for-tenant": ctx.tenant } },
	);
}

export default function NotFound(props: Level["props"]) {
	return h("main", null, `nothing at ${props.rest} of ${props.site}`);
}
