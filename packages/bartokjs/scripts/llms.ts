// Writes `llms.txt` from the docs' contents pages, so that the file lists
// every page with the description that the docs give it.
//
//     node scripts/llms.ts           writes the file
//     node scripts/llms.ts --check   fails if the file is out of date
//
// A page that no contents page links to is an error in both modes.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, posix } from "node:path";

const root = join(import.meta.dirname, "..");
const target = join(root, "llms.txt");

const INTRO = `# Bartok

> Bartok is a type-safe server framework for JavaScript and TypeScript. The package is \`bartokjs\` on npm. The same app runs on Node, Bun, and Deno, and on Cloudflare Workers, AWS Lambda, Fastly Compute, Vercel, and Netlify.

The links below are relative to this file. The pages are Markdown files in the package's \`docs\` folder, so an installed package has them in \`node_modules/bartokjs/docs\`.

When you upgrade the package, read its changelog for every version after the one that was installed: \`CHANGELOG.md\` in the package, which is \`node_modules/bartokjs/CHANGELOG.md\` once the new version is installed. A version with breaking changes lists them first, under "Breaking changes", and a table at the top of the file names those versions. The same notes are at https://github.com/bartokjs/bartokjs/releases.

Bartok differs from Express, Fastify, Hono, and Elysia in these ways:

- A route's parameter is in braces: \`/links/{id}\`. \`/links/:id\` is a route for the literal path \`/links/:id\`.
- The most specific route wins. The order of the routes doesn't matter.
- A handler returns a response: \`json()\`, \`text()\`, \`html()\`, or \`empty()\` from \`bartokjs\`, or a Fetch \`Response\`. It can't return a plain object or a string.
- A redirect is returned too: \`redirect("/somewhere")\` from \`bartokjs\`, with a 302 unless the \`status\` option sets a 301, a 303, a 307, or a 308.
- \`ctx.body\` only exists on a route with a body parser, like \`parseJson(schema)\`. \`ctx.query\` only exists on a route with \`schema({ query })\`.
- A hook applies to the routes that come after it. A request that matches no route runs no hooks, unless the app has an \`onNoRoute()\`.
- A feature that an app adds has an entry of its own: \`bartokjs/serve\`, \`bartokjs/cors\`, \`bartokjs/cookie\`, \`bartokjs/session\`. The package is ESM only.
`;

const REPOSITORY = "https://github.com/bartokjs/bartokjs/tree/main";

const OTHER_PACKAGES = [
	"- [`@bartokjs/ws`](packages/ws): WebSocket support, on Node, Bun, Deno, Cloudflare Workers, and uWebSockets.js",
	"- [`@bartokjs/openapi`](packages/openapi): generates an OpenAPI document from what an app's routes declare",
	"- [`@bartokjs/uwebsockets`](packages/uwebsockets): runs a Bartok app on uWebSockets.js",
	"- [`@bartokjs/pages`](packages/pages): Bartok Pages, a metaframework built on top of Bartok and Vite: pages with layouts, data from the server, and client-side navigation. It has an `llms.txt` and a `docs` folder of its own, so an installed package has them in `node_modules/@bartokjs/pages`",
	"- [`@bartokjs/preact`](packages/preact) and [`@bartokjs/react`](packages/react): the Preact and React renderers for Bartok Pages",
	"- Each of the other packages has a `readme.md` with its documentation, so an installed package has it in `node_modules`, as `node_modules/@bartokjs/ws/readme.md`",
].map((line) => line.replaceAll("](packages/", `](${REPOSITORY}/packages/`));

const read = (page: string): string =>
	readFileSync(join(root, "docs", page), "utf8");

/** The list items under each `##` heading of a contents page. */
function lists(page: string): Map<string, string[]> {
	const folder = posix.dirname(page);
	const found = new Map<string, string[]>();
	let items: string[] = [];

	for (const line of read(page).split("\n")) {
		if (line.startsWith("## ")) {
			items = [];
			found.set(line.slice(3), items);
			continue;
		}

		const item = /^- \[(.+?)\]\(([^)]+)\)(.*)$/.exec(line);
		if (!item) continue;
		const [, title, link, rest] = item;
		items.push(`- [${title}](${posix.join("docs", folder, link!)})${rest}`);
	}

	return found;
}

/** The platforms' pages, which the deploying page has in a table. */
function platforms(): string[] {
	const items: string[] = [];

	for (const line of read("deploying.md").split("\n")) {
		const row = /^\| .* \| (.+?) +\| \[.+?\]\((.+?\.md)\) +\|$/.exec(line);
		if (!row) continue;
		const [, uses, link] = row;
		const title = /^# (.+)$/m.exec(read(link!))![1];
		items.push(`- [${title}](docs/${link}): the entry file uses ${uses}`);
	}

	return items;
}

function section(title: string, items: string[] | undefined): string {
	if (!items?.length) throw new Error(`Nothing to list under "${title}"`);
	return `## ${title}\n\n${items.join("\n")}\n`;
}

const contents = lists("README.md");
const reference = [...lists("reference/README.md").values()].flat();
const and = contents.get("And") ?? [];

const text = [
	INTRO,
	section("Start here", contents.get("Start here")),
	section("Guide", contents.get("The guide")),
	section(
		"Coming from another framework",
		contents.get("Coming from another framework"),
	),
	section("Recipes", contents.get("Recipes")),
	section("Deploying", [
		...and.filter((item) => item.includes("(docs/deploying.md)")),
		...platforms(),
		"- [Bundling an app into one file](docs/bundling.md): for the platforms that take a single file",
	]),
	section("Reference", reference),
	section("Extending Bartok", contents.get("Extending Bartok")),
	section("Optional", [
		...and.filter((item) => item.includes("(docs/faq.md)")),
		...OTHER_PACKAGES,
	]),
].join("\n");

const missing = readdirSync(join(root, "docs"), { recursive: true })
	.map((entry) => String(entry).replaceAll("\\", "/"))
	.filter((page) => page.endsWith(".md") && !page.endsWith("README.md"))
	.filter((page) => !text.includes(`(docs/${page})`))
	.sort();

if (missing.length) {
	console.error(
		`No contents page links to: ${missing.join(", ")}. Add each to docs/README.md or docs/reference/README.md.`,
	);
	process.exit(1);
}

if (process.argv.includes("--check")) {
	if (readFileSync(target, "utf8") !== text) {
		console.error("llms.txt is out of date. Run `pnpm run llms`.");
		process.exit(1);
	}
} else {
	writeFileSync(target, text);
}
