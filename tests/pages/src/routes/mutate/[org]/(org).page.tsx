import { useState } from "react";
import { said } from "../said.ts";
import { rename } from "./rename.ts";
import { role } from "./role.ts";

export default function OrgPage() {
	const [result, setResult] = useState("");

	return (
		<main>
			<button
				id="rename"
				onClick={() => void said(rename({ name: "Ada" })).then(setResult)}
			>
				Rename
			</button>
			<button id="role" onClick={() => void said(role()).then(setResult)}>
				Role
			</button>
			<p id="result">{result}</p>
		</main>
	);
}
