import {
	refused,
	type BoundaryHead,
	type BoundaryProps,
} from "@bartokjs/pages";
import { Link } from "@bartokjs/react";
import { fetchLinks } from "../../links.ts";
import type { Levels } from "../../routes.gen.ts";

type Level = Levels["links/[slug].page"];

export async function clientLoad({ params, signal }: Level["clientLoad"]) {
	const link = (await fetchLinks(signal)).find(
		(link) => link.slug === params.slug,
	);

	// A refused page is rendered as its `Boundary`, with this status.
	return link ? { link } : refused(404, params.slug);
}

export const head: Level["head"] = ({ link }) => ({
	title: `/${link.slug} | Short links`,
});

export default function LinkPage({ link }: Level["props"]) {
	return (
		<main>
			<h1>/{link.slug}</h1>
			<p>
				Goes to <a href={link.url}>{link.url}</a>, and has {link.visits} visits.
			</p>
		</main>
	);
}

export const boundaryHead: BoundaryHead = {
	title: "No such link | Short links",
};

export function Boundary({ data }: BoundaryProps) {
	return (
		<main>
			<h1>No such link</h1>
			<p>
				There's no link named <code>/{String(data)}</code>. See{" "}
				<Link href="/links">the links</Link>.
			</p>
		</main>
	);
}
