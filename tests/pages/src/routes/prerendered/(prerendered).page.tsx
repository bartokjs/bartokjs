import { useState } from "react";
import type { Levels } from "../../routes.react.gen.ts";

// Written as a file when the app is built for a server (`prerender` in
// `vite.config.ts`): the server that the build starts is told what it is
// started for, so the page says who asked for it.
export function serverLoad() {
	const { process } = globalThis as {
		process?: { env?: Record<string, string | undefined> };
	};
	return {
		by:
			process?.env?.BARTOK_PAGES_PRERENDER === "1" ? "the build" : "a request",
	};
}

export default function PrerenderedPage(
	props: Levels["prerendered/(prerendered).page"]["props"],
) {
	const [count, setCount] = useState(0);

	return (
		<main>
			<p>
				Rendered for <span id="by">{props.by}</span>
			</p>
			<button id="count" onClick={() => setCount(count + 1)}>
				{count}
			</button>
		</main>
	);
}
