import { loaded } from "@bartokjs/pages";
import type { Levels } from "../../../routes.react.gen.ts";

type Level = Levels["both/passed/[...other].page"];

// The next page at every path under the folder, with data of the server:
// what the browser asks for after another page declined there.
export function serverLoad({ ctx }: Level["serverLoad"]) {
	return loaded(
		{ other: ctx.params.other, query: ctx.request.queryString },
		{ status: 404 },
	);
}

export const head: Level["head"] = { title: "Nothing there" };

export default function OtherPage(props: Level["props"]) {
	return (
		<main>
			<p id="other">
				{`Nothing at ${props.other}${props.query && ` with ${props.query}`}`}
			</p>
		</main>
	);
}
