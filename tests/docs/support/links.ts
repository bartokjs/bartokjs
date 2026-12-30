// What the guide's examples import as "./links.ts": the links of the link
// shortener, in memory.
export interface Link {
	id: string;
	slug: string;
	url: string;
	createdAt: Date;
}

const links: Link[] = [
	{
		id: "1",
		slug: "bartok",
		url: "https://github.com/bartokjs/bartokjs",
		createdAt: new Date("2026-12-20T09:00:00Z"),
	},
];

export async function listLinks(): Promise<Link[]> {
	return links;
}

/** The link with that ID or slug, or `null`. */
export async function findLink(idOrSlug: string): Promise<Link | null> {
	return (
		links.find((link) => link.id === idOrSlug || link.slug === idOrSlug) ?? null
	);
}

/** Thrown by `createLink` when another link has the slug. */
export class SlugTaken extends Error {}

export async function createLink(input: {
	url: string;
	slug?: string;
}): Promise<Link> {
	const slug = input.slug ?? Math.random().toString(36).slice(2, 8);
	if (links.some((link) => link.slug === slug)) throw new SlugTaken(slug);

	const link: Link = {
		id: String(links.length + 1),
		slug,
		url: input.url,
		createdAt: new Date(),
	};
	links.push(link);
	return link;
}

/** How many times a link was visited on each of the last days. */
export async function countVisits(
	id: number,
	days: number,
): Promise<{ day: string; visits: number }[]> {
	return Array.from({ length: days }, (_, i) => ({
		day: new Date(Date.UTC(2026, 11, 20 - i)).toISOString().slice(0, 10),
		visits: (id * 7 + i * 3) % 11,
	}));
}

/** Writes down that a link was visited. */
export async function recordVisit(slug: string): Promise<void> {
	await new Promise((resolve) => setTimeout(resolve, 200));
	console.log(`A visit of ${slug} was recorded`);
}

/** How many links there are. Takes a while, as a real one would. */
export async function countLinks(): Promise<number> {
	await new Promise((resolve) => setTimeout(resolve, 50));
	return links.length;
}

/** A report that takes two seconds, unless it's told to stop. */
export async function slowReport(options: {
	signal: AbortSignal;
}): Promise<{ visits: number }> {
	await new Promise<void>((resolve, reject) => {
		const timer = setTimeout(resolve, 2000);
		options.signal.addEventListener("abort", () => {
			clearTimeout(timer);
			reject(options.signal.reason);
		});
	});
	return { visits: 42 };
}

/** The visits after the one with that ID, as they happen: two of them. */
export async function* visitsSince(
	last: number,
	signal: AbortSignal,
): AsyncGenerator<{ id: number; slug: string }> {
	for (let id = last + 1; id <= last + 2 && !signal.aborted; id++) {
		yield { id, slug: "bartok" };
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
}
