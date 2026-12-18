import { useState } from "react";

function Thrower(): never {
	throw new Error("Thrown while rendering in the browser, for the tests");
}

/** Throws while it is rendered in the browser, once its button is clicked. */
export default function RenderErrorPage() {
	const [thrown, setThrown] = useState(false);

	return (
		<main>
			<h1>Fine so far</h1>
			<button id="throw" onClick={() => setThrown(true)}>
				Throw
			</button>
			{thrown && <Thrower />}
		</main>
	);
}
