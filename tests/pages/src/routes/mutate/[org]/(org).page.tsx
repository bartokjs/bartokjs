import { useState } from "react";
import { said } from "../said.ts";
import { rename } from "./rename.ts";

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
			<p id="result">{result}</p>
		</main>
	);
}
