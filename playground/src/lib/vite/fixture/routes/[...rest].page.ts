import { h } from "preact";
import { loaded } from "../../../index.ts";
import type { Levels } from "../routes.gen.ts";

type Level = Levels["[...rest].page"];

export function serverLoad(ctx: Level["ctx"]) {
	return loaded({ rest: ctx.params.rest, site: ctx.site }, { status: 404 });
}

export default function NotFound(props: Level["props"]) {
	return h("main", null, `nothing at ${props.rest} of ${props.site}`);
}
