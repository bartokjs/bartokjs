import { useServices } from "@bartokjs/react";
import { useState } from "react";
import type { Levels, Services } from "../../routes.react.gen.ts";

type Level = Levels["services/loaded.page"];

// A load of both sides that asks the app's API with a service: the typed
// client of its side (`src/services.server.ts`, `src/services.client.ts`),
// which asks the app itself on the server and the network in the browser.
export async function load({ services }: Level["load"]) {
	const answer = await services.api.get("/api/visitor");
	return {
		visitor: answer.status === 200 ? answer.body.visitor : "nobody at all",
		side: services.side,
	};
}

export default function LoadedPage(props: Level["props"]) {
	// A component has the services of the side that renders it, and what
	// runs after the page is taken over has the browser's.
	const services = useServices<Services>();
	const [asked, setAsked] = useState("");

	return (
		<main>
			<p id="loaded">{`Loaded for ${props.visitor} with the services of the ${props.side}`}</p>
			<button
				id="ask"
				type="button"
				onClick={() =>
					void services.api.get("/api/visitor").then((answer) => {
						const visitor =
							answer.status === 200 ? answer.body.visitor : "nobody at all";
						setAsked(
							`Asked for ${visitor} with the services of the ${services.side}`,
						);
					})
				}
			>
				Ask
			</button>
			<p id="asked">{asked}</p>
		</main>
	);
}
