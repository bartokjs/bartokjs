// Writes `llms.txt` from the docs' contents page, so that the file lists
// every page with the description that the docs give it.
//
//     node scripts/llms.ts           writes the file
//     node scripts/llms.ts --check   fails if the file is out of date
//
// A page that the contents page does not link to is an error in both modes.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const target = join(root, "llms.txt");

const INTRO = `# Bartok Pages

> Bartok Pages is a metaframework built on top of Bartok and Vite: pages with layouts, data loading, server functions, and client-side navigation. The package is \`@bartokjs/pages\` on npm, and the UI library comes from a renderer package: \`@bartokjs/react\` or \`@bartokjs/preact\`.

The links below are relative to this file. The pages are Markdown files in the package's \`docs\` folder, so an installed package has them in \`node_modules/@bartokjs/pages/docs\`.

When you upgrade the package, read the changelog for every version after the one that was installed. All of Bartok's packages have the same version and one changelog, which the \`bartokjs\` package includes: \`node_modules/bartokjs/CHANGELOG.md\`, once the new version is installed. A version with breaking changes lists them first, under "Breaking changes", and a table at the top of the file names those versions. The same notes are at https://github.com/bartokjs/bartokjs/releases.

Bartok Pages differs from Next.js, React Router, and TanStack Start in these ways:

- A page is a file in \`src/routes\` whose name ends with \`.page.tsx\`: \`links/[slug].page.tsx\` is at \`/links/{slug}\`. A layout is \`layout.tsx\`. A \`page.tsx\` in a folder isn't a page.
- A name in parentheses isn't part of the path, so \`(home).page.tsx\` is the index page of its folder. \`[...rest].page.tsx\` is a catch-all.
- A page loads its data in a load function: \`serverLoad\` runs on the server, \`clientLoad\` runs in the browser, and \`load\` runs on the server for a document and in the browser for a navigation. There's no \`loader\` export. The component receives the data as its props, and \`Levels["links/[slug].page"]["props"]\` from \`src/routes.gen.ts\` is their type.
- A page or a layout can only export the names that Bartok Pages reads (\`default\`, \`serverLoad\`, \`clientLoad\`, \`load\`, \`serverHooks\`, \`head\`, \`Boundary\`, and a few more), and types. Any other export fails the build.
- The document's title and tags are the \`head\` export of a page or a layout. There's no component and no hook for the head.
- A link is the renderer's \`Link\`, from \`@bartokjs/react\` or \`@bartokjs/preact\`. A plain \`<a>\` loads a new document. The hooks (\`useParams()\`, \`useLocation()\`, \`useNavigate()\`, \`useForm()\`) come from the renderer too.
- A guard is a Bartok hook: a layout's \`serverHooks\` export is a Bartok chain, and it runs for the pages under the layout and for their data.
- A server function is a \`const\` at the top level of a module under \`src\`, created with \`serverForm()\`, \`serverMutation()\`, or \`serverQuery()\`. There's no \`"use server"\` directive.
- HTML that the server creates, such as rendered Markdown or an article from a CMS, is returned from a load function with \`markup()\` and shown with the renderer's \`<Markup>\`. A document then contains the HTML once. A string that a component sets with \`dangerouslySetInnerHTML\` is in the document twice: in the page, and in the page's data.
- \`src/routes.gen.ts\` and \`src/routes.client.gen.ts\` are generated from the files in \`src/routes\`. Don't edit them. Vite writes them again when it starts and when the pages change.
- \`vite build\` builds the client and the server.
`;

const REPOSITORY = "https://github.com/bartokjs/bartokjs/tree/main";

const OTHER_PACKAGES = [
	"- [`@bartokjs/react`](packages/react): the React renderer, with the hooks and the link component. An installed package has its documentation in `node_modules/@bartokjs/react/readme.md`",
	"- [`@bartokjs/preact`](packages/preact): the Preact renderer, with the same hooks and link component. An installed package has its documentation in `node_modules/@bartokjs/preact/readme.md`",
	"- [`bartokjs`](packages/bartokjs): Bartok, the server framework that an app's server is written with. An installed package has an index of its documentation in `node_modules/bartokjs/llms.txt`",
].map((line) => line.replaceAll("](packages/", `](${REPOSITORY}/packages/`));

/** The list items under each `##` heading of the contents page. */
function lists(): Map<string, string[]> {
	const found = new Map<string, string[]>();
	let items: string[] = [];
	const contents = readFileSync(join(root, "docs/README.md"), "utf8");

	for (const line of contents.split("\n")) {
		if (line.startsWith("## ")) {
			items = [];
			found.set(line.slice(3), items);
			continue;
		}

		const item = /^- \[(.+?)\]\(([^)]+)\)(.*)$/.exec(line);
		if (!item) continue;
		const [, title, link, rest] = item;
		items.push(`- [${title}](docs/${link})${rest}`);
	}

	return found;
}

const text = [
	INTRO,
	...[...lists()].map(([title, items]) => {
		if (items.length === 0) throw new Error(`Nothing to list under "${title}"`);
		return `## ${title}\n\n${items.join("\n")}\n`;
	}),
	`## Optional\n\n${OTHER_PACKAGES.join("\n")}\n`,
].join("\n");

const missing = readdirSync(join(root, "docs"))
	.filter((page) => page.endsWith(".md") && page !== "README.md")
	.filter((page) => !text.includes(`(docs/${page})`))
	.sort();

if (missing.length) {
	console.error(
		`The contents page does not link to: ${missing.join(", ")}. Add each to docs/README.md.`,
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
