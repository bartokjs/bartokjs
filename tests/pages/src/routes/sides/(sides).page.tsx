import { useEffect, useState } from "react";
import type { Levels } from "../../routes.react.gen.ts";
import { MARK, width } from "./width.client.ts";
import { askLength, WORD, wordLength } from "./word.server.ts";

type Level = Levels["sides/(sides).page"];

// What each side has of the two files: the server says here, and the
// browser once the page is its own.
export function serverLoad() {
	return { server: `${typeof WORD} ${typeof width} ${wordLength()}` };
}

export default function SidesPage(props: Level["props"]) {
	const [browser, setBrowser] = useState("");
	useEffect(() => {
		void askLength().then((length) =>
			setBrowser(
				`${typeof WORD} ${typeof wordLength} ${typeof width} ${length} ${MARK}`,
			),
		);
	}, []);

	return (
		<main>
			<h1>Sides</h1>
			<p id="server">{props.server}</p>
			<p id="browser">{browser}</p>
		</main>
	);
}
