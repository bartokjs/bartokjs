import { loaded } from "@bartokjs/pages";
import type { Levels } from "../../routes.react.gen.ts";

export function serverLoad({
	ctx,
}: Levels["status/(status).page"]["serverLoad"]) {
	return loaded(
		{},
		{
			status: 400,
			headers: {
				"X-Custom-Header": "Custom value",
				"X-Method": ctx.request.method,
			},
		},
	);
}

export default function StatusPage() {
	return (
		<main>
			<h1>A status and headers</h1>
		</main>
	);
}
