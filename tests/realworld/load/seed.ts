import type { ConduitStore, UserRow } from "../src/conduit.ts";
import {
	articleBodies,
	articleDescriptions,
	articleSlugs,
	articleTitles,
	commentBodies,
	emails,
	passwords,
	tags,
	usernames,
} from "./traffic.ts";

/** What the load needs to know about the store it runs against. */
export interface Seeded {
	users: UserRow[];
	/** Who wrote each article, so that a change can come from its author. */
	authors: Map<string, UserRow>;
}

/**
 * Fills a store with the users and the articles that the load generator
 * asks for, so that most requests find something: 200 users, 500 articles
 * with tags and comments, and some following and favourites.
 */
export async function seed(conduit: ConduitStore): Promise<Seeded> {
	const users: UserRow[] = [];
	for (let i = 0; i < usernames.length; i++) {
		try {
			users.push(
				await conduit.users.create({
					username: usernames[i]!,
					email: emails[i]!,
					password: passwords[i % passwords.length]!,
				}),
			);
		} catch {
			// The generator's pools have the odd name twice.
		}
	}

	const authors = new Map<string, UserRow>();
	for (const [i, slug] of articleSlugs.entries()) {
		const author = users[i % users.length]!;
		try {
			await conduit.articles.create({
				slug,
				title: articleTitles[i % articleTitles.length]!,
				description: articleDescriptions[i % articleDescriptions.length]!,
				body: articleBodies[i % articleBodies.length]!,
				tagList: [tags[i % tags.length]!, tags[(i * 7 + 3) % tags.length]!],
				authorId: author.id,
			});
		} catch {
			continue;
		}
		authors.set(slug, author);

		for (let c = 0; c < (i % 4) + 1; c++) {
			await conduit.comments.create({
				slug,
				body: commentBodies[(i + c) % commentBodies.length]!,
				authorId: users[(i + c + 1) % users.length]!.id,
			});
		}
	}

	for (const [i, user] of users.entries()) {
		for (let n = 1; n <= 5; n++) {
			await conduit.follows.add(user.id, users[(i + n) % users.length]!.id);
			await conduit.favorites.add(
				user.id,
				articleSlugs[(i * 3 + n) % articleSlugs.length]!,
			);
		}
	}

	return { users, authors };
}
