import { useState } from "react";
import type { Levels } from "../routes.react.gen.ts";
import { SECRET } from "../secret.ts";

export function serverLoad() {
	return { metadata: SECRET.length - 18 };
}

export const head: Levels["(home).page"]["head"] = {
	title: "The page title",
};

export default function HomePage(props: Levels["(home).page"]["props"]) {
	const [count, setCount] = useState(0);

	return (
		<main>
			<h1>Hello world!</h1>
			<p id="metadata">Metadata: {props.metadata}</p>
			<button onClick={() => setCount(count + 1)}>Clicked: {count}</button>
		</main>
	);
}
