import { motto } from "../../queries.ts";
import type { Levels } from "../../routes.react.gen.ts";

type Level = Levels["both/plain.page"];

// The same line on both sides, without the context: on the server the
// query finds it in the store (`asyncContext()`, in `shared.ts`).
export async function load() {
	return { motto: await motto() };
}

export default function PlainLoadPage(props: Level["props"]) {
	return (
		<main>
			<p id="motto">{props.motto}</p>
		</main>
	);
}
