import { Link } from "@bartokjs/react";
import { site } from "../../addresses.ts";

export default function Home() {
	return (
		<main>
			<h1>Home</h1>
			<ul>
				{site.alternates("/{lang}").map(({ params, href }) => (
					<li key={params.lang}>
						<Link id={`home-${params.lang}`} href={href}>
							{params.lang}
						</Link>
					</li>
				))}
			</ul>
		</main>
	);
}
