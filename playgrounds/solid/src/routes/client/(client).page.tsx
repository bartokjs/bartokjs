import type { HeadOf } from "@bartokjs/pages";
import { Counter } from "../../components/Counter.tsx";

export const head: HeadOf = { title: "Client | Pages with Solid" };

/**
 * A page that the browser renders: its document is an empty shell, and
 * nothing of it is taken over. So it reads what only a browser has while
 * it is rendered. `vite.config.ts` says which pages are such.
 */
export default function ClientPage() {
	return (
		<main>
			<h1>Client</h1>
			<p id="width">This window is {window.innerWidth} pixels wide.</p>
			<p>
				<Counter />
			</p>
		</main>
	);
}
