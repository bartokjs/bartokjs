import { Link } from "@bartokjs/react";

export default function HashAnchorPage() {
	return (
		<main>
			<h1 id="top">Top</h1>
			<Link id="down" href="#bottom">
				Down
			</Link>
			<div style={{ height: "3000px" }} />
			<h2 id="bottom">Bottom</h2>
			{/* Not the app's link: the browser's own. */}
			<a id="up" href="#top">
				Up
			</a>
		</main>
	);
}
