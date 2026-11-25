import { faker } from "@faker-js/faker";
import { routes, type WeightedRoute } from "./routes.ts";

// A load for the RealWorld app that looks like the real thing: routes asked
// for by weight, a few articles and users far more popular than the rest,
// and about one request in twenty that is junk. Written by the user for
// measuring routers; ported from his notes with small changes (the pools are
// exported, and a request says which route it is for).

faker.seed(42);

// --- Generate stable pools of fake data ---

const NUM_USERS = 200;
const NUM_ARTICLES = 500;
const NUM_TAGS = 30;
const NUM_COMMENTS_PER_ARTICLE = 20; // max comment ID per article

// Usernames
export const usernames = Array.from({ length: NUM_USERS }, () =>
	faker.internet
		.username()
		.toLowerCase()
		.replace(/[^a-z0-9_-]/g, ""),
);

// Article slugs: "title-words-here-abc123"
export const articleSlugs = Array.from({ length: NUM_ARTICLES }, () => {
	const title = faker.lorem.words({ min: 3, max: 7 });
	const id = faker.string.alphanumeric(6).toLowerCase();
	return `${title.replace(/\s+/g, "-").toLowerCase()}-${id}`;
});

// Tags
export const tags = Array.from({ length: NUM_TAGS }, () =>
	faker.word.noun().toLowerCase(),
);

// Emails and passwords (for login/register)
export const emails = Array.from({ length: NUM_USERS }, () =>
	faker.internet.email().toLowerCase(),
);

export const passwords = Array.from({ length: 50 }, () =>
	faker.internet.password({ length: faker.number.int({ min: 8, max: 20 }) }),
);

// Article content pools
export const articleTitles = Array.from({ length: 200 }, () =>
	faker.lorem.sentence({ min: 3, max: 10 }).replace(/\.$/, ""),
);

export const articleDescriptions = Array.from({ length: 200 }, () =>
	faker.lorem.sentence({ min: 8, max: 20 }),
);

export const articleBodies = Array.from({ length: 100 }, () =>
	faker.lorem.paragraphs({ min: 2, max: 6 }, "\n\n"),
);

// User profile fields
export const bios = Array.from({ length: 100 }, () =>
	faker.lorem.sentence({ min: 5, max: 15 }),
);

export const avatarUrls = Array.from({ length: 50 }, () =>
	faker.image.avatar(),
);

// Comment bodies
export const commentBodies = Array.from({ length: 200 }, () =>
	faker.lorem.sentences({ min: 1, max: 4 }),
);

// --- Popularity distributions (Zipf-like) ---
// A few items get most of the traffic, the long tail gets little.

function zipfWeights(n: number, exponent = 1.2): number[] {
	const weights = Array.from({ length: n }, (_, i) => 1 / (i + 1) ** exponent);
	const sum = weights.reduce((a, b) => a + b, 0);
	return weights.map((w) => w / sum);
}

const articlePopularity = zipfWeights(NUM_ARTICLES);
const userPopularity = zipfWeights(NUM_USERS, 0.8); // flatter than articles

// Seeded weighted random pick from a pool
function pickWeighted<T>(pool: T[], weights: number[], rng: () => number): T {
	const r = rng();
	let cumulative = 0;
	for (let i = 0; i < pool.length; i++) {
		cumulative += weights[i]!;
		if (r < cumulative) return pool[i]!;
	}
	return pool[pool.length - 1]!;
}

// --- Junk / illegal requests that every real server sees ---

// Credential stuffing lists — the kind of combos bots cycle through
const stuffedCreds = [
	{ email: "admin@admin.com", password: "admin" },
	{ email: "admin@example.com", password: "password" },
	{ email: "admin@example.com", password: "admin123" },
	{ email: "root@localhost", password: "root" },
	{ email: "test@test.com", password: "test" },
	{ email: "test@test.com", password: "123456" },
	{ email: "user@example.com", password: "password123" },
	{ email: "info@site.com", password: "letmein" },
	{ email: "admin@site.com", password: "qwerty" },
	{ email: "admin@admin.com", password: "P@ssw0rd" },
	{ email: "contact@company.com", password: "welcome1" },
	{ email: "support@site.com", password: "changeme" },
];

type JunkEntry = {
	method: string;
	path: string;
	weight: number;
	body?: (rng: () => number) => unknown;
};

const junkRequests: JunkEntry[] = [
	// Bot scanners & WordPress probes
	{ method: "GET", path: "/wp-login.php", weight: 8 },
	{ method: "GET", path: "/wp-admin/", weight: 5 },
	{
		method: "POST",
		path: "/wp-login.php",
		weight: 4,
		body: (rng) => {
			const cred = pick(stuffedCreds, rng);
			return `log=${encodeURIComponent(cred.email)}&pwd=${encodeURIComponent(cred.password)}&wp-submit=Log+In`;
		},
	},
	{ method: "GET", path: "/wp-content/uploads/", weight: 3 },
	{ method: "GET", path: "/wp-includes/wlwmanifest.xml", weight: 2 },
	{ method: "GET", path: "/xmlrpc.php", weight: 3 },
	{ method: "GET", path: "/administrator/", weight: 2 },
	{ method: "GET", path: "/admin/", weight: 3 },
	{ method: "GET", path: "/admin/login", weight: 2 },
	{ method: "GET", path: "/phpmyadmin/", weight: 2 },
	{ method: "GET", path: "/.env", weight: 6 },
	{ method: "GET", path: "/.git/config", weight: 4 },
	{ method: "GET", path: "/.git/HEAD", weight: 3 },
	{ method: "GET", path: "/.DS_Store", weight: 2 },
	{ method: "GET", path: "/server-status", weight: 2 },
	{ method: "GET", path: "/phpinfo.php", weight: 2 },
	{ method: "GET", path: "/info.php", weight: 1 },
	{ method: "GET", path: "/config.json", weight: 2 },
	{ method: "GET", path: "/debug/vars", weight: 1 },

	// Legit but missing resources
	{ method: "GET", path: "/favicon.ico", weight: 15 },
	{ method: "GET", path: "/robots.txt", weight: 8 },
	{ method: "GET", path: "/sitemap.xml", weight: 4 },
	{ method: "GET", path: "/manifest.json", weight: 3 },
	{ method: "GET", path: "/apple-touch-icon.png", weight: 2 },
	{ method: "GET", path: "/apple-touch-icon-precomposed.png", weight: 2 },

	// Misspellings & typos
	{ method: "GET", path: "/artcile/some-post", weight: 3 },
	{ method: "GET", path: "/articles/some-post", weight: 4 },
	{ method: "GET", path: "/aritcle/some-post", weight: 1 },
	{ method: "GET", path: "/profle/someone", weight: 2 },
	{ method: "GET", path: "/profiles/someone", weight: 3 },
	{ method: "GET", path: "/setings", weight: 1 },
	{ method: "GET", path: "/edtior", weight: 1 },
	{ method: "GET", path: "/registar", weight: 1 },
	{ method: "GET", path: "/api/artcles", weight: 2 },
	{ method: "GET", path: "/api/aritcles", weight: 1 },
	{ method: "GET", path: "/api/tag", weight: 2 },
	{ method: "GET", path: "/api/profile/someone", weight: 2 },

	// Trailing slashes
	{ method: "GET", path: "/api/articles/", weight: 3 },
	{ method: "GET", path: "/api/tags/", weight: 2 },
	{ method: "GET", path: "/login/", weight: 2 },
	{ method: "GET", path: "/settings/", weight: 1 },

	// Wrong HTTP methods
	{ method: "DELETE", path: "/", weight: 1 },
	{ method: "PUT", path: "/api/tags", weight: 1 },
	{ method: "POST", path: "/api/articles/feed", weight: 1 },
	{ method: "PATCH", path: "/api/user", weight: 2 },
	{ method: "DELETE", path: "/api/user", weight: 1 },
	{ method: "PUT", path: "/api/users/login", weight: 1 },

	// Path traversal attempts
	{ method: "GET", path: "/../../etc/passwd", weight: 3 },
	{ method: "GET", path: "/%2e%2e/%2e%2e/etc/passwd", weight: 2 },
	{ method: "GET", path: "/..%252f..%252f..%252fetc/passwd", weight: 1 },
	{
		method: "GET",
		path: "/api/articles/..%2f..%2f..%2fetc%2fpasswd",
		weight: 1,
	},

	// SQL injection probes
	{ method: "GET", path: "/api/articles?author=' OR 1=1--", weight: 2 },
	{
		method: "GET",
		path: "/api/articles?tag='; DROP TABLE articles;--",
		weight: 1,
	},
	{
		method: "GET",
		path: "/api/articles?limit=20&offset=0 UNION SELECT * FROM users--",
		weight: 1,
	},
	{ method: "GET", path: "/article/' OR ''='", weight: 1 },
	{ method: "GET", path: "/profile/admin'--", weight: 1 },

	// XSS attempts
	{ method: "GET", path: "/article/<script>alert(1)</script>", weight: 2 },
	{ method: "GET", path: "/profile/<img onerror=alert(1) src=x>", weight: 1 },
	{ method: "GET", path: "/?tag=<script>document.cookie</script>", weight: 1 },

	// Credential stuffing on the real login endpoint
	{
		method: "POST",
		path: "/api/users/login",
		weight: 8,
		body: (rng) => ({
			user: pick(stuffedCreds, rng),
		}),
	},
	// Bots trying SQL injection via login
	{
		method: "POST",
		path: "/api/users/login",
		weight: 2,
		body: () => ({
			user: { email: "' OR 1=1--", password: "' OR 1=1--" },
		}),
	},
	// Spam registrations
	{
		method: "POST",
		path: "/api/users",
		weight: 3,
		body: (rng) => ({
			user: {
				username: `bot${Math.floor(rng() * 99999)}`,
				email: `bot${Math.floor(rng() * 99999)}@tempmail.xyz`,
				password: "bot12345",
			},
		}),
	},
	// Malformed / empty login bodies
	{ method: "POST", path: "/api/users/login", weight: 2, body: () => ({}) },
	{
		method: "POST",
		path: "/api/users/login",
		weight: 1,
		body: () => "not json",
	},
	{ method: "POST", path: "/api/users/login", weight: 1, body: () => null },

	// Nonsense / random crawl paths
	{ method: "GET", path: "/api/v1/articles", weight: 3 },
	{ method: "GET", path: "/api/v2/users", weight: 2 },
	{ method: "GET", path: "/graphql", weight: 2 },
	{ method: "POST", path: "/graphql", weight: 2 },
	{ method: "GET", path: "/api", weight: 2 },
	{ method: "GET", path: "/api/", weight: 2 },
	{ method: "GET", path: "/health", weight: 3 },
	{ method: "GET", path: "/healthz", weight: 2 },
	{ method: "GET", path: "/ready", weight: 1 },
	{ method: "GET", path: "/metrics", weight: 2 },
	{ method: "GET", path: "/about", weight: 3 },
	{ method: "GET", path: "/contact", weight: 2 },
	{ method: "GET", path: "/search", weight: 3 },
	{ method: "GET", path: "/search?q=javascript", weight: 2 },
	{ method: "GET", path: "/feed", weight: 2 },
	{ method: "GET", path: "/rss", weight: 2 },
	{ method: "GET", path: "/atom.xml", weight: 1 },
];

const junkTotalWeight = junkRequests.reduce((s, r) => s + r.weight, 0);
const junkWeights = junkRequests.map((r) => r.weight / junkTotalWeight);

// --- Build the request list ---

interface TrafficRequest {
	method: string;
	path: string;
	body?: unknown;
	/** The route that the request is for. Junk has none. */
	route?: WeightedRoute;
	/** The article that the request is about, if any. */
	slug?: string;
}

function pick<T>(pool: T[], rng: () => number): T {
	return pool[Math.floor(rng() * pool.length)]!;
}

function buildRequest(
	pattern: string,
	method: string,
	rng: () => number,
): { path: string; query: string; body?: unknown; slug?: string } {
	let path = pattern;
	let query = "";
	let body: unknown = undefined;

	// :slug
	let slug: string | undefined;
	if (path.includes(":slug")) {
		slug = pickWeighted(articleSlugs, articlePopularity, rng);
		path = path.replace(":slug", slug);
	}

	// :username
	if (path.includes(":username")) {
		path = path.replace(
			":username",
			pickWeighted(usernames, userPopularity, rng),
		);
	}

	// :id (comment)
	if (path.includes(":id")) {
		path = path.replace(
			":id",
			String(Math.floor(rng() * NUM_COMMENTS_PER_ARTICLE) + 1),
		);
	}

	// Query params for specific routes
	if (pattern === "/") {
		const roll = rng();
		if (roll < 0.4) {
			query = `?tag=${pick(tags, rng)}`;
		} else if (roll < 0.55) {
			query = "?global=yes";
		}
	}

	if (pattern === "/api/articles" && method === "GET") {
		const roll = rng();
		const offset = Math.floor(rng() * 5) * 20;
		if (roll < 0.3) {
			query = `?tag=${pick(tags, rng)}&limit=20&offset=${offset}`;
		} else if (roll < 0.5) {
			query = `?author=${pickWeighted(usernames, userPopularity, rng)}&limit=20&offset=${offset}`;
		} else if (roll < 0.6) {
			query = `?favorited=${pickWeighted(usernames, userPopularity, rng)}&limit=20&offset=${offset}`;
		} else if (offset > 0) {
			query = `?limit=20&offset=${offset}`;
		}
	}

	if (pattern === "/api/articles/feed") {
		const offset = Math.floor(rng() * 3) * 20;
		if (offset > 0) {
			query = `?limit=20&offset=${offset}`;
		}
	}

	// Request bodies
	if (pattern === "/api/users/login") {
		body = {
			user: {
				email: pick(emails, rng),
				password: pick(passwords, rng),
			},
		};
	}

	if (pattern === "/api/users" && method === "POST") {
		body = {
			user: {
				username: pick(usernames, rng),
				email: pick(emails, rng),
				password: pick(passwords, rng),
			},
		};
	}

	if (pattern === "/api/user" && method === "PUT") {
		// Users typically update 1-2 fields at a time
		const fields: Record<string, string> = {};
		const roll = rng();
		if (roll < 0.3) {
			fields.bio = pick(bios, rng);
		} else if (roll < 0.5) {
			fields.image = pick(avatarUrls, rng);
		} else if (roll < 0.65) {
			fields.username = pick(usernames, rng);
			fields.email = pick(emails, rng);
		} else if (roll < 0.8) {
			fields.password = pick(passwords, rng);
		} else {
			// Full update
			fields.bio = pick(bios, rng);
			fields.image = pick(avatarUrls, rng);
			fields.email = pick(emails, rng);
		}
		body = { user: fields };
	}

	if (pattern === "/api/articles" && method === "POST") {
		const numTags = rng() < 0.7 ? Math.floor(rng() * 4) + 1 : 0;
		const tagList =
			numTags > 0
				? Array.from(
						new Set(Array.from({ length: numTags }, () => pick(tags, rng))),
					)
				: undefined;
		body = {
			article: {
				title: pick(articleTitles, rng),
				description: pick(articleDescriptions, rng),
				body: pick(articleBodies, rng),
				...(tagList && { tagList }),
			},
		};
	}

	if (pattern === "/api/articles/:slug" && method === "PUT") {
		// Usually update one or two fields
		const article: Record<string, string> = {};
		const roll = rng();
		if (roll < 0.4) {
			article.title = pick(articleTitles, rng);
		} else if (roll < 0.6) {
			article.body = pick(articleBodies, rng);
		} else if (roll < 0.8) {
			article.title = pick(articleTitles, rng);
			article.description = pick(articleDescriptions, rng);
		} else {
			article.title = pick(articleTitles, rng);
			article.description = pick(articleDescriptions, rng);
			article.body = pick(articleBodies, rng);
		}
		body = { article };
	}

	if (pattern === "/api/articles/:slug/comments" && method === "POST") {
		body = {
			comment: { body: pick(commentBodies, rng) },
		};
	}

	return { path, query, body, slug };
}

function generateTraffic(count: number): TrafficRequest[] {
	// Simple seeded LCG for fast, deterministic random numbers
	let state = 12345;
	function rng(): number {
		state = (state * 1664525 + 1013904223) & 0x7fffffff;
		return state / 0x7fffffff;
	}

	// Build weighted route selection
	const totalWeight = routes.reduce((sum, r) => sum + r.weight, 0);
	const routeWeights = routes.map((r) => r.weight / totalWeight);

	const requests: TrafficRequest[] = [];

	const JUNK_RATIO = 0.05; // ~5% of traffic is junk

	for (let i = 0; i < count; i++) {
		if (rng() < JUNK_RATIO) {
			const junk = pickWeighted(junkRequests, junkWeights, rng);
			const junkBody = junk.body?.(rng);
			requests.push({
				method: junk.method,
				path: junk.path,
				...(junkBody !== undefined && { body: junkBody }),
			});
		} else {
			const route = pickWeighted(routes, routeWeights, rng);
			const { path, query, body, slug } = buildRequest(
				route.path,
				route.method,
				rng,
			);
			requests.push({
				method: route.method,
				path: path + query,
				route,
				slug,
				...(body !== undefined && { body }),
			});
		}
	}

	return requests;
}

export { generateTraffic, type TrafficRequest };
