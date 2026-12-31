import { loaded, redirect, refused } from "@bartokjs/pages";
import type { Levels } from "../../../routes.react.gen.ts";

type Level = Levels["client/loaded/(loaded).page"];

// A page that the browser renders and that is loaded for its document
// (`{ mode: "client", data: true }`): the shell has the page's data and
// head, and the status, the headers and a redirect are the document's.
export function serverLoad({ ctx }: Level["serverLoad"]) {
	const query = new URLSearchParams(ctx.request.queryString);
	if (query.has("redirect")) return redirect("/redirect/target");
	if (query.has("refuse")) return refused(403, "Not for you");
	return loaded(
		{ greeting: `Hello, ${query.get("name") ?? "nobody"}!` },
		{ headers: { "X-Loaded": "for the document" } },
	);
}

export const head: Level["head"] = (props) => ({ title: props.greeting });

export default function ClientLoadedPage(props: Level["props"]) {
	return (
		<main>
			<p id="greeting">{props.greeting}</p>
		</main>
	);
}
