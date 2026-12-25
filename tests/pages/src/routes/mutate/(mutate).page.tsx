import { useState } from "react";
import { add, decline, leave, name } from "../../mutations.ts";
import { motto, shout } from "../../queries.ts";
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
			{button("special", async () => {
				const names = [];
				for (const number of [NaN, Infinity, -Infinity, -0, 1.5]) {
					names.push(await name(number));
				}
				return names.join(" ");
			})}
			{button("decline", () => decline())}
			{button("touch", () => touch())}
			{button("leave", () => leave())}
			{button("leave-stay", () => leave(undefined, { stay: true }))}
			{button("elsewhere", () => rename({ name: "Ada" }))}
			{button("shout", () =>
				shout({ text: "ada & co" }).then(
					({ said, at }) => `${said} at ${at.toISOString()}`,
				),
			)}
			{button("shout-long", () =>
				shout({ text: "é".repeat(600) }).then(({ length }) => length),
			)}
			{button("shout-bad", () => shout({ text: 1 as unknown as string }))}
			{button("motto", () => motto())}
			<p id="result">{result}</p>
		</main>
	);
}
