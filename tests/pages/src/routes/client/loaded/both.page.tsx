import type { Levels } from "../../../routes.react.gen.ts";
import { told } from "../../both/told.ts";

type Level = Levels["client/loaded/both.page"];

// The same in a page whose shell has the page's data
// (`{ mode: "client", data: true }`): the server runs the load for the
// document, and the browser renders with what it gave.
export async function load(c: Level["load"]) {
	return {
		// With the context alone, which is all that the server needs.
		item: await told.run(c.ctx, { text: "loaded shell" }),
		side: c.ctx ? "server" : "browser",
	};
}

export default function ClientLoadedBothPage(props: Level["props"]) {
	return (
		<main>
			<p id="item">
				{props.item.said} from {props.item.from}, loaded on the {props.side}
			</p>
		</main>
	);
}
