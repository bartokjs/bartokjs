import type { Conduit, UserRow } from "../src/conduit.ts";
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
export function seed(conduit: Conduit): Seeded {
	const users: UserRow[] = [];
	for (let i = 0; i < usernames.length; i++) {
		try {
			users.push(
				conduit.users.create({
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
	articleSlugs.forEach((slug, i) => {
		const author = users[i % users.length]!;
		try {
			conduit.articles.create({
				slug,
				title: articleTitles[i % articleTitles.length]!,
				description: articleDescriptions[i % articleDescriptions.length]!,
				body: articleBodies[i % articleBodies.length]!,
				tagList: [tags[i % tags.length]!, tags[(i * 7 + 3) % tags.length]!],
				authorId: author.id,
			});
		} catch {
			return;
		}
		authors.set(slug, author);

		for (let c = 0; c < (i % 4) + 1; c++) {
			conduit.comments.create({
				slug,
				body: commentBodies[(i + c) % commentBodies.length]!,
				authorId: users[(i + c + 1) % users.length]!.id,
			});
		}
	});

	users.forEach((user, i) => {
		for (let n = 1; n <= 5; n++) {
			conduit.follows.add(user.id, users[(i + n) % users.length]!.id);
			conduit.favorites.add(
				user.id,
				articleSlugs[(i * 3 + n) % articleSlugs.length]!,
			);
		}
	});

	return { users, authors };
}
