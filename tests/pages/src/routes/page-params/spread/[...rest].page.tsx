import type { Levels } from "../../../routes.react.gen.ts";

type Level = Levels["page-params/spread/[...rest].page"];

export function serverLoad(ctx: Level["ctx"]) {
	return { rest: ctx.params.rest };
}

export default function RestPage(props: Level["props"]) {
	return (
		<main>
			<p id="param">{props.rest}</p>
		</main>
	);
}
