import type { Levels } from "../../../routes.react.gen.ts";
import { told } from "../told.ts";

type Level = Levels["both/guarded/[id].page"];

// Behind the layout's guard. On the server the load has what the layout's
// hooks left on the context, and in the browser it has no context at all.
export async function load(c: Level["load"]) {
	return {
		item: await told.run(c, { text: `guarded ${c.params.id}` }),
		guard: c.ctx ? c.ctx.guard : "not here",
	};
}

export default function GuardedItemPage(props: Level["props"]) {
	return (
		<main>
			<p id="item">
				{props.item.said} from {props.item.from}
			</p>
			<p id="guard">The guard: {props.guard}</p>
		</main>
	);
}
