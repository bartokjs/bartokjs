import type { Levels } from "../../routes.react.gen.ts";

type Level = Levels["client/stored.page"];

// A page that the browser renders, with data that only the browser has:
// nothing of the server is asked for.
export function clientLoad() {
	return { stored: localStorage.getItem("client-load") ?? "nothing" };
}

export default function ClientStoredPage(props: Level["props"]) {
	return (
		<main>
			<p id="stored">
				{"stored" in props ? `Stored: ${props.stored}` : "Stored: not yet"}
			</p>
		</main>
	);
}
