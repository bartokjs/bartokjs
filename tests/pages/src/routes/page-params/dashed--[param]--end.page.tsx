import type { Levels } from "../../routes.react.gen.ts";

type Level = Levels["page-params/dashed--[param]--end.page"];

// Two dashes in the file's name are a slash in the path:
// `/page-params/dashed/{param}/end`.
export function serverLoad({ ctx }: Level["serverLoad"]) {
	return { param: ctx.params.param };
}

export default function DashedPage(props: Level["props"]) {
	return (
		<main>
			<p id="param">{props.param}</p>
		</main>
	);
}
