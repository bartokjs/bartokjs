import { Link, useParams } from "@bartokjs/react";
import type { Levels } from "../../routes.react.gen.ts";

type Level = Levels["page-params/[param].page"];

export function serverLoad(ctx: Level["ctx"]) {
	return { param: ctx.params.param };
}

export const head: Level["head"] = (_props, { params }) => ({
	title: params.param,
});

export default function ParamPage(props: Level["props"]) {
	// The same parameter, without a load.
	const params = useParams<Level["ctx"]["params"]>();
	return (
		<main>
			<p id="param">{props.param}</p>
			<p id="hooked">{params.param}</p>
			<Link
				id="next"
				href={`/page-params/${encodeURIComponent(props.param + " next")}`}
			>
				Next
			</Link>
		</main>
	);
}
