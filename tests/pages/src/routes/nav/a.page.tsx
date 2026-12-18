import { hold } from "../../hold.ts";
import type { Levels } from "../../routes.react.gen.ts";

// Waits for the tests where the address says so.
export async function serverLoad(ctx: Levels["nav/a.page"]["ctx"]) {
	if (ctx.request.queryString === "?hold") await hold();
	return {};
}

export default function NavAPage() {
	return (
		<main>
			<h1>Client-side navigation test page A</h1>
		</main>
	);
}
