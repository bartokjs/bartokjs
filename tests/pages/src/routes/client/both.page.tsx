import type { Levels } from "../../routes.react.gen.ts";
import { told } from "../both/told.ts";

type Level = Levels["client/both.page"];

// A load of both sides in a page that the browser renders. Its document
// is a shell, for which nothing of the page runs: so the browser runs the
// load there too.
export async function load(c: Level["load"]) {
	return {
		item: await told.run(c, { text: "shell" }),
		side: c.ctx ? "server" : "browser",
	};
}

export default function ClientBothPage(props: Level["props"]) {
	return (
		<main>
			<p id="item">
				{props.item.said} from {props.item.from}, loaded on the {props.side}
			</p>
		</main>
	);
}
