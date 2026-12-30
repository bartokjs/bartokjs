// What the guide's examples import as "./db.ts": a database in memory.
import type { Link } from "./links.ts";

export interface Db {
	links: {
		list(owner: string): Promise<Link[]>;
		remove(id: string, owner: string): Promise<boolean>;
	};
}

export function createDb(): Db {
	const links: (Link & { owner: string })[] = [
		{
			id: "1",
			slug: "bartok",
			url: "https://github.com/bartokjs/bartokjs",
			createdAt: new Date("2026-12-20T09:00:00Z"),
			owner: "fatih",
		},
	];

	return {
		links: {
			async list(owner) {
				return links.filter((link) => link.owner === owner);
			},
			async remove(id, owner) {
				const index = links.findIndex(
					(link) => link.id === id && link.owner === owner,
				);
				if (index < 0) return false;
				links.splice(index, 1);
				return true;
			},
		},
	};
}

/** The database of the app, for the examples that close it. */
export const db = {
	...createDb(),
	async close(): Promise<void> {
		console.log("The database is closed");
	},
};
