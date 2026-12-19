import { useState } from "react";
import { add, decline, leave } from "../../mutations.ts";
import { touch } from "../session/touch.ts";
import { rename } from "./[org]/rename.ts";
import { said } from "./said.ts";

export default function MutatePage() {
	const [result, setResult] = useState("");
	const button = (id: string, call: () => Promise<unknown>) => (
		<button id={id} onClick={() => void said(call()).then(setResult)}>
			{id}
		</button>
	);

	return (
		<main>
			{button("add", () =>
				add({ a: 2, b: 3 }).then(
					({ sum, at }) => `${sum} at ${at.toISOString()}`,
				),
			)}
			{button("bad", () => add({ a: 2, b: "three" as unknown as number }))}
			{button("decline", () => decline())}
			{button("touch", () => touch())}
			{button("leave", () => leave())}
			{button("leave-stay", () => leave(undefined, { stay: true }))}
			{button("elsewhere", () => rename({ name: "Ada" }))}
			<p id="result">{result}</p>
		</main>
	);
}
