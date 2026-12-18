import { useState } from "react";
import { Link, useNavigationBlocker } from "@bartokjs/react";

export default function BlockerPage() {
	const [text, setText] = useState("");
	const blocker = useNavigationBlocker(text !== "");

	return (
		<main>
			<input value={text} onChange={(event) => setText(event.target.value)} />{" "}
			<Link href="/blocker/elsewhere">Elsewhere</Link>
			{blocker.isBlocking && (
				<p>
					<button id="stay" onClick={blocker.stay}>
						Stay
					</button>{" "}
					<button id="leave" onClick={blocker.leave}>
						Leave
					</button>
				</p>
			)}
		</main>
	);
}
