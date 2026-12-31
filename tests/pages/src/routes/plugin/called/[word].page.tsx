import { QueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { serverQuery } from "@bartokjs/pages";
import { useParams, useRequestContext } from "@bartokjs/react";
import type { StandardSchema } from "bartokjs";
import { parentOf } from "bartokjs/fetch";
import { Suspense } from "react";
import type { Levels } from "../../../routes.react.gen.ts";

type Level = Levels["plugin/called/[word].page"];

export const head: Level["head"] = { title: "A query that the server calls" };

const Text: StandardSchema<{ text: string }> = {
	"~standard": {
		version: 1,
		vendor: "test",
		validate(value) {
			const text = (value as { text?: unknown } | undefined)?.text;
			return typeof text === "string"
				? { value: { text } }
				: { issues: [{ message: "A text is needed", path: ["text"] }] };
		},
	},
};

/**
 * A query of this page: it has the page's parameter, the reader's cookie,
 * and what the plugin's hooks made, whoever calls it. It says whether it
 * was asked from inside the app, which is how the server calls it.
 */
const echo = serverQuery(Text, (ctx: Level["ctx"], input) => ({
	said: `${ctx.params.word} ${input.text}`.toUpperCase(),
	at: new Date(0),
	visitor:
		/(?:^|; )visitor=([^;]*)/.exec(
			ctx.request.headers.get("cookie") ?? "",
		)?.[1] ?? "nobody",
	from: parentOf(ctx.request) ? "the server" : "the browser",
	plugin: ctx.queries instanceof QueryClient,
}));

type Echo = Awaited<ReturnType<typeof echo>>;

const say = (echo: Echo) =>
	`${echo.said} at ${echo.at.getTime()} for ${echo.visitor} from ${echo.from}` +
	(echo.plugin ? "" : ", without the plugin's hooks");

// A load calls the query with its own context: for a document, and for
// the page's data after a navigation.
export async function serverLoad({ ctx }: Level["serverLoad"]) {
	return { loaded: await echo.run(ctx, { text: "loaded" }) };
}

export default function CalledPage(props: Level["props"]) {
	return (
		<main>
			<h1>A query that the server calls</h1>
			<p id="loaded">{say(props.loaded)}</p>
			<Suspense fallback={<p id="rendered-waiting">Asking.</p>}>
				<Rendered />
			</Suspense>
		</main>
	);
}

// No load began this query. On the server the component calls it with the
// request's context, while the page is rendered, and a moment after the
// document was begun. In the browser there is no context, and the same
// line asks the server, after a navigation: a document brings the query.
// Its data is a text, since the plugin sends a query as JSON.
function Rendered() {
	const ctx = useRequestContext();
	const { word } = useParams<Level>();
	const { data } = useSuspenseQuery({
		queryKey: ["echo", word],
		queryFn: async ({ signal }) => {
			await new Promise((resolve) => setTimeout(resolve, 50));
			return say(await echo.run(ctx, { text: "rendered" }, { signal }));
		},
	});

	return <p id="rendered">{data}</p>;
}
