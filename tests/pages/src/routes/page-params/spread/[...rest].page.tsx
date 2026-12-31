import { serverQuery } from "@bartokjs/pages";
import { useState } from "react";
import type { Levels } from "../../../routes.react.gen.ts";
import { said } from "../../mutate/said.ts";

type Level = Levels["page-params/spread/[...rest].page"];

export function serverLoad({ ctx }: Level["serverLoad"]) {
	return { rest: ctx.params.rest };
}

// A query of the page's own module: it has the rest of the path that the
// page has, which the browser sends with the call.
const where = serverQuery((ctx: Level["ctx"]) => ({ rest: ctx.params.rest }));

export default function RestPage(props: Level["props"]) {
	const [result, setResult] = useState("");

	return (
		<main>
			<p id="param">{props.rest}</p>
			<button id="where" onClick={() => void said(where()).then(setResult)}>
				Where
			</button>
			<p id="result">{result}</p>
		</main>
	);
}
