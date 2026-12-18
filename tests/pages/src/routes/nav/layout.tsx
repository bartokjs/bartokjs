import { useState, type ReactNode } from "react";
import { Link, useLocation } from "@bartokjs/react";

export default function NavLayout(props: { children: ReactNode }) {
	const [count, setCount] = useState(0);
	const { current, pending } = useLocation();

	return (
		<div>
			<button id="state" onClick={() => setCount(count + 1)}>
				State test: {count}
			</button>
			<nav>
				<Link href="/nav">Home</Link>{" "}
				<Link id="to-a" href="/nav/a?hold">
					A
				</Link>{" "}
				<Link id="to-b" href={`/nav/b${current.search}`}>
					B
				</Link>{" "}
				{/* From the page that is shown, also while another is on its way. */}
				<a id="relative-link" href="relative">
					Relative
				</a>
			</nav>
			{pending && <p id="pending">Navigating to: {pending.href}</p>}
			{props.children}
		</div>
	);
}
