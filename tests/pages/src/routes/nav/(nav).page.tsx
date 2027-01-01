import { Link, useLocation, useNavigate } from "@bartokjs/react";
import { useTransition } from "react";

export default function NavHomePage() {
	const { current } = useLocation();
	const tall = current.searchParams.has("scroll");
	const navigate = useNavigate();
	const [, startTransition] = useTransition();

	return (
		<main>
			<h1>Client-side navigation test page home</h1>
			{/* React shows nothing of a navigation until a transition of the
			    app's is over: one that waited for the page would never be. */}
			<button
				id="to-b-in-transition"
				onClick={() =>
					startTransition(async () => {
						await Promise.resolve();
						// Nothing to wait for, whatever is written before it.
						await navigate("/nav/b");
					})
				}
			>
				B, in a transition
			</button>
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
