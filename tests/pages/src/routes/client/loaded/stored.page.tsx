import type { Levels } from "../../../routes.react.gen.ts";

type Level = Levels["client/loaded/stored.page"];

export function serverLoad() {
	return { from: "the server" };
}

// The shell has the server's data, and this runs with it before the page
// is rendered for the first time: there is nothing to take over.
export async function clientLoad(context: Level["clientLoad"]) {
	return {
		...(await context.serverData()),
		stored: localStorage.getItem("client-load") ?? "nothing",
	};
}

export default function ClientLoadedStoredPage(props: Level["props"]) {
	return (
		<main>
			<p id="from">From {props.from}</p>
			<p id="stored">
				{"stored" in props ? `Stored: ${props.stored}` : "Stored: not yet"}
			</p>
		</main>
	);
}
