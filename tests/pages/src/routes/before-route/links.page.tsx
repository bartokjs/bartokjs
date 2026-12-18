import { Link } from "@bartokjs/react";

export default function BeforeRouteLinksPage() {
	return (
		<main>
			<Link id="redirect" href="/before-route/redirect">
				Redirect
			</Link>{" "}
			<Link id="rewrite" href="/before-route/rewrite">
				Rewrite
			</Link>
		</main>
	);
}
