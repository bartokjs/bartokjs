import { signToken } from "../src/auth.ts";
import { toUser } from "../src/serialize.ts";
import type { User } from "../src/types.ts";
import { TEST_SECRET, type TestApp } from "./helpers.ts";

// What the earlier attempt did with routes for tests only: fill the store
// with users and articles. Here the tests write to the store directly.

export const RANDOM_NAMES = [
	"Rosalee Dines",
	"Tamara Bizier",
	"Essie Brigance",
	"Dolly Massman",
	"Blythe Palomo",
	"Jodie Becher",
	"Caitlin Carney",
	"Zelma Mcbride",
	"Lakeisha Hane",
	"Latonya Mcmurtrie",
	"Shemika Tunison",
	"Karey Cray",
	"Noreen Jean",
	"Jack Jordon",
	"Colby Mieles",
	"Etha Burden",
	"Aracely Castilla",
	"Mona Arriola",
	"Bronwyn Mrozek",
	"Cheyenne Kube",
	"Mara Madia",
	"Muriel Sedgwick",
	"Dewitt Brakefield",
	"Carma Vachon",
	"Michal Hawks",
	"Donnetta Peterkin",
];

function nameToEmail(name: string): string {
	return `${name.toLowerCase().split(/\s+/).filter(Boolean).join(".")}@example.com`;
}

/**
 * The 26 users above, each with the password "<name>'s password", and 21
 * articles, one by each of the first 21, the oldest first.
 */
export async function populate({ conduit }: TestApp): Promise<void> {
	for (const name of RANDOM_NAMES) {
		await conduit.users.create({
			email: nameToEmail(name),
			username: name,
			password: `${name}'s password`,
		});
	}

	// The newest is #20, so a listing reads 20 down to 0.
	for (let i = 0; i <= 20; i++) {
		const author = (await conduit.users.findByUsername(RANDOM_NAMES[i]!))!;
		await conduit.articles.create({
			slug: `article-${i}`,
			title: `Article #${i} title`,
			description: `Article #${i} description`,
			body: `Article #${i} body`,
			tagList: [],
			authorId: author.id,
		});
	}
}

/**
 * John Doe and Jane Foo with 50 articles: John's are #0 to #20, Jane's #21
 * to #49, the oldest first. Gives the two users and the slugs.
 */
export async function populate2({
	conduit,
}: TestApp): Promise<{ john: User; jane: User; slugs: string[] }> {
	const john = await conduit.users.create({
		email: "john.doe@example.com",
		username: "John Doe",
		password: "topsecret",
	});
	const jane = await conduit.users.create({
		email: "jane.foo@example.com",
		username: "Jane Foo",
		password: "topsecret",
	});

	const slugs: string[] = [];
	for (let i = 0; i <= 49; i++) {
		const isJohn = i <= 20;
		const owner = isJohn ? "John" : "Jane";
		const slug = `${isJohn ? "johns-article" : "janes-article"}-${i}`;
		await conduit.articles.create({
			slug,
			title: `${owner}'s article #${i} title`,
			description: `${owner}'s article #${i} description`,
			body: `${owner}'s article #${i} body`,
			tagList: [owner, `x${Math.floor(i / 10)}`, `y${i % 10}`],
			authorId: (isJohn ? john : jane).id,
		});
		slugs.push(slug);
	}

	return {
		john: toUser(john, signToken(TEST_SECRET, john)),
		jane: toUser(jane, signToken(TEST_SECRET, jane)),
		slugs,
	};
}
