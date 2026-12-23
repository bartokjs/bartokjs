import { Link } from "@bartokjs/react";

export default function HomePage() {
	return (
		<main>
			<h1>Short links</h1>
			<p>
				A link shortener that only lists its links. See{" "}
				<Link href="/links">the links</Link>.
			</p>
			<p>
				The browser renders every page. There's no server: The host sends the
				same <code>index.html</code> for every path.
			</p>
		</main>
	);
}
