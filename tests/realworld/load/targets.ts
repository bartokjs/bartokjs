import { writeFileSync } from "node:fs";
import { signToken } from "../src/auth.ts";
import type { UserRow } from "../src/conduit.ts";
import type { Seeded } from "./seed.ts";
import { articleSlugs, generateTraffic } from "./traffic.ts";

// How many of the least popular articles the changes are spread over.
const UNPOPULAR = 100;

/**
 * Writes the load as targets for Vegeta, one JSON object on each line.
 *
 * The generator gives the method, the path and the body. Here a request to
 * a route that knows about users also gets a token: always where a user is
 * needed, half of the time where one is optional. A change to an article
 * comes from its author, so that it is not just turned away.
 */
export async function writeTargets(
	file: string,
	origin: string,
	secret: string,
	{ users, authors }: Seeded,
	count: number,
): Promise<void> {
	const tokens = new Map<string, string>();
	for (const user of users) {
		tokens.set(user.id, await signToken(secret, user));
	}

	let state = 2024;
	const random = () => {
		state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
		return state / 4294967296;
	};

	const lines: string[] = [];
	for (const request of generateTraffic(count)) {
		const header: Record<string, string[]> = {};
		const route = request.route;
		let path = request.path;

		// The generator picks the article of every request by popularity,
		// also for a request that deletes it or gives it a new title, and with
		// that a new address. Against a real store, the most popular articles
		// would be gone within seconds, and the requests for them would be
		// answered with a 404 from then on. So a change goes to an article
		// from the unpopular end, and comes from its author.
		let author: UserRow | undefined;
		if (
			route?.path === "/api/articles/:slug" &&
			route.method !== "GET" &&
			request.slug
		) {
			const slug =
				articleSlugs[
					articleSlugs.length - 1 - Math.floor(random() * UNPOPULAR)
				]!;
			path = path.replace(request.slug, slug);
			author = authors.get(slug);
		}

		if (
			route &&
			(route.auth === "required" ||
				(route.auth === "optional" && random() < 0.5))
		) {
			const user = author ?? users[Math.floor(random() * users.length)]!;
			header.Authorization = [`Token ${tokens.get(user.id)!}`];
		}

		let body: string | undefined;
		if (request.body !== undefined) {
			const isForm =
				typeof request.body === "string" && request.body.includes("=");
			body = Buffer.from(
				typeof request.body === "string"
					? request.body
					: JSON.stringify(request.body),
			).toString("base64");
			header["Content-Type"] = [
				isForm ? "application/x-www-form-urlencoded" : "application/json",
			];
		}

		// The junk has paths that cannot be sent as they are.
		if (/[^\x21-\x7e]|[<>"`{}|\\^]/.test(path)) path = encodeURI(path);

		lines.push(
			JSON.stringify({
				method: request.method,
				url: origin + path,
				header,
				body,
			}),
		);
	}

	writeFileSync(file, lines.join("\n") + "\n");
}
