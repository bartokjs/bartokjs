import type { Levels } from "../../routes.react.gen.ts";

type Level = Levels["page-params/[param].page"];

export function serverLoad(ctx: Level["ctx"]) {
	return { param: ctx.params.param };
}

export const head: Level["head"] = (_props, { params }) => ({
	title: params.param,
});

export default function ParamPage(props: Level["props"]) {
	return (
		<main>
			<p id="param">{props.param}</p>
		</main>
	);
}
