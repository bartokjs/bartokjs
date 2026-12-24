import { Link, useLocation } from "@bartokjs/react";
import { site } from "../../addresses.ts";

export default function Home() {
	const here = site.at(useLocation().current);
	return (
		<main>
			<h1>Home</h1>
			<ul>
				{here.alternates("/{lang}").map(({ params, href }) => (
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
