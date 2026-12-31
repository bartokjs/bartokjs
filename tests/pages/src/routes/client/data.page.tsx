import { redirect, refused } from "@bartokjs/pages";
import type { Levels } from "../../routes.react.gen.ts";

type Level = Levels["client/data.page"];

// Not run for the page's document, which is a shell: the browser asks for
// the page's data, and what guards the page answers then.
export function serverLoad({ ctx }: Level["serverLoad"]) {
	const query = new URLSearchParams(ctx.request.queryString);
	if (query.has("redirect")) return redirect("/redirect/target");
	if (query.has("refuse")) return refused(403, "Not for you");
	return { greeting: `Hello, ${query.get("name") ?? "nobody"}!` };
}

export const head: Level["head"] = (props) => ({ title: props.greeting });

export default function ClientDataPage(props: Level["props"]) {
	return (
		<main>
			<p id="greeting">{props.greeting}</p>
		</main>
	);
}
