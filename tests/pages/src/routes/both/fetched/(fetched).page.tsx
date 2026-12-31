import type { Levels } from "../../../routes.react.gen.ts";

type Level = Levels["both/fetched/(fetched).page"];

export async function load({ ctx, fetch, locals }: Level["load"]) {
	const typed = await locals.api.get("/api/visitor");
	// And without the client, at an address beside the page's.
	const plain = await fetch("../api/visitor");
	const { visitor } = (await plain.json()) as { visitor: string };
	return {
		side: ctx ? "server" : "browser",
		typed: typed.status === 200 ? typed.body.visitor : "nobody at all",
		plain: visitor,
	};
}

export default function FetchedPage(props: Level["props"]) {
	return (
		<main>
			<p id="fetched">{`Fetched for ${props.typed} and ${props.plain} on the ${props.side}`}</p>
		</main>
	);
}
