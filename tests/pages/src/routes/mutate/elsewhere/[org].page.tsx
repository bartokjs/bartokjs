import { useState } from "react";
import { rename } from "../[org]/rename.ts";
import { role } from "../[org]/role.ts";
import { said } from "../said.ts";

// A page that is not under the folder of the functions that it calls, with
// a parameter of the same name as that folder's: the functions are not
// called with this page's, and are called for the page that `at()` says.
export default function ElsewherePage() {
	const [result, setResult] = useState("");
	const button = (id: string, call: () => Promise<unknown>) => (
		<button
			id={id}
			onClick={() =>
				// A call may throw before it asks.
				void said(Promise.resolve().then(call)).then(setResult)
			}
		>
			{id}
		</button>
	);

	return (
		<main>
			{button("rename", () => rename({ name: "Ada" }))}
			{button("rename-at", () =>
				rename.at("/mutate/acme%20%26%20co")({ name: "Ada" }),
			)}
			{button("rename-nowhere", () =>
				rename.at("/mutate/elsewhere/acme")({ name: "Ada" }),
			)}
			{button("role-at", () => role.at("/mutate/other?invite=yes")())}
			<p id="result">{result}</p>
		</main>
	);
}
