import { useState } from "react";
import type { HeadOf } from "@bartokjs/pages";

export const head: HeadOf = { title: "A policy, in the browser" };

// The browser's to render (`mode` in `vite.config.ts`): its document is a
// shell, for which no level of the page runs. It has the nonce all the
// same, since the app's chain says it before any page is looked for.
export default function CspClientPage() {
	const [count, setCount] = useState(0);

	return (
		<main>
			<h1>A page of the browser under a policy</h1>
			<button id="csp-count" onClick={() => setCount(count + 1)}>
				Clicked {count}
			</button>
		</main>
	);
}
