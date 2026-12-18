import { Link, useLocation } from "@bartokjs/react";

export default function NavHomePage() {
	const { current } = useLocation();
	const tall = current.searchParams.has("scroll");

	return (
		<main>
			<h1>Client-side navigation test page home</h1>
			{tall && <div style={{ height: "3000px" }} />}
			<footer>
				The end.{" "}
				{/* Down here, so that clicking it leaves the page where it is. */}
				<Link id="to-b-below" href={`/nav/b${current.search}`}>
					B
				</Link>
			</footer>
		</main>
	);
}
