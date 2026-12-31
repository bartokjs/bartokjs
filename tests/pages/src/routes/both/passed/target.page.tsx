import { useLocation } from "@bartokjs/react";
import type { Levels } from "../../../routes.react.gen.ts";

type Level = Levels["both/passed/target.page"];

export function load(c: Level["load"]) {
	return { side: c.ctx ? "server" : "browser", asked: c.url.pathname };
}

// Where a rewrite leads to. It is rendered for its own path, at the
// address that the visitor asked for.
export default function TargetPage(props: Level["props"]) {
	const { rendered } = useLocation();
	return (
		<main>
			<p id="target">
				{`The target, rendered for ${rendered.pathname}${rendered.search}, loaded on the ${props.side} for ${props.asked}`}
			</p>
		</main>
	);
}
