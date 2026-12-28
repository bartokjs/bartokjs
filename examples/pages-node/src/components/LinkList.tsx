import { useState } from "react";
import { Link } from "@bartokjs/react";
import type { ShortLink } from "../links.ts";

// The filter is the browser's state, so it works after the page is hydrated.
export function LinkList(props: { links: ShortLink[] }) {
	const [filter, setFilter] = useState("");
	const shown = props.links.filter((link) => link.slug.includes(filter));

	return (
		<>
			<p>
				<label>
					Filter{" "}
					<input
						value={filter}
						onChange={(event) => setFilter(event.currentTarget.value)}
					/>
				</label>
			</p>
			<ul>
				{shown.map((link) => (
					<li key={link.slug}>
						<Link href={`/links/${link.slug}`}>/{link.slug}</Link>
					</li>
				))}
			</ul>
		</>
	);
}
