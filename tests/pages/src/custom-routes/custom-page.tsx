import { loaded } from "@bartokjs/pages";
import { useState } from "react";

export function serverLoad() {
	return loaded({}, { headers: { "X-Custom-Header": "custom" } });
}

export default function CustomPage() {
	const [count, setCount] = useState(0);

	return (
		<main>
			<p>Custom Page</p>
			<button onClick={() => setCount(count + 1)}>Clicked: {count}</button>
		</main>
	);
}
