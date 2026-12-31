import { hold } from "../../hold.ts";
import type { Levels } from "../../routes.react.gen.ts";

// Waits for the tests where the address says so, or for a time where they
// cannot be heard (`hold.ts`).
export async function serverLoad({ ctx }: Levels["nav/a.page"]["serverLoad"]) {
	if (ctx.request.queryString === "?hold") {
		await hold(ctx.request.adapter.name === "fastly" ? 2_000 : undefined);
	}

	return {};
}

export default function NavAPage() {
	return (
		<main>
			<h1>Client-side navigation test page A</h1>
		</main>
	);
}
