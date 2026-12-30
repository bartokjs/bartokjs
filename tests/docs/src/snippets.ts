// The `ts` snippets of the docs (`packages/bartokjs/docs`) as modules that
// TypeScript can check against the source of the packages. `check.ts` here
// checks them, and the website asks the same modules for the types that it
// shows over a snippet's names.
//
// Each snippet is a module of its own. One that starts with an import is
// taken as it is. Any other is a fragment, and gets the page's prelude
// before it: what the page's snippets assume without saying, written in a
// comment that is not shown:
//
//   <!-- snippets
//   import { bartok, json } from "bartokjs";
//   declare const db: Db;
//   -->
//
// A snippet imports the files that its page's examples speak of
// ("./users.ts") from the folder of `support/` that is here for the page's
// folder (`support/guide/` for a page of the guide, `support/` itself for a
// page beside the folders). A snippet that cannot be checked has
// `<!-- snippet: skip -->` on the line before it.
import {
	copyFileSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const here = resolve(import.meta.dirname, "..");

/** The repository's folder. */
export const root = resolve(here, "../..");

const core = join(root, "packages/bartokjs");
const docs = join(core, "docs");

/**
 * The pages whose snippets are checked, by their paths in the docs' folder.
 * Of the reference only the pages that were written to be checked are among
 * them: the snippets of its other pages are fragments without a prelude.
 * Most pages for the platforms need the platforms' types.
 */
export const CHECKED = [
	"guide",
	"recipes",
	"extending",
	"reference/compress.md",
	"reference/localized-routes.md",
	"aws-lambda.md",
	"faq.md",
	"in-five-minutes.md",
	"server.md",
	"whats-it-called-in-bartok.md",
];

export interface Snippet {
	/** Path of the module that was written for the snippet. */
	file: string;
	/** Path of the snippet's page. */
	page: string;
	/** Line of the page that the snippet's code begins on, from 1. */
	line: number;
	/** The code as the page has it, without the indent of its fence. */
	code: string;
	/** How many lines the module has before the code: the page's prelude. */
	preludeLines: number;
	/** How many characters the module has before the code. */
	offset: number;
}

export interface Written {
	/** The folder that the modules are in. */
	folder: string;
	/** The project that the modules are checked in. */
	tsconfig: string;
	pages: string[];
	snippets: Snippet[];
}

function markdownFiles(path: string): string[] {
	if (statSync(path).isFile()) return path.endsWith(".md") ? [path] : [];
	return readdirSync(path)
		.filter((name) => !name.startsWith(".") && name !== "node_modules")
		.flatMap((name) => markdownFiles(join(path, name)));
}

/**
 * Writes the snippets of the docs as modules, with a project to check them
 * in, into a folder of this package, which is emptied first.
 *
 * @param paths The pages, or folders of pages. Without any, the pages of
 *   {@link CHECKED}.
 * @param name The folder's name. Two programs that write at the same time
 *   need a name each.
 */
export function writeSnippets(
	paths: readonly string[] = [],
	name = ".snippets",
): Written {
	const folder = join(here, name);
	const pages = (
		paths.length
			? paths.map((path) => resolve(path))
			: CHECKED.map((path) => join(docs, path))
	).flatMap(markdownFiles);

	rmSync(folder, { recursive: true, force: true });
	mkdirSync(folder, { recursive: true });

	const snippets: Snippet[] = [];
	for (const page of pages) {
		const lines = readFileSync(page, "utf8").split("\n");
		// A page outside the docs' folder, such as the repository's readme,
		// has a folder beside those of the docs' pages.
		const inDocs = relative(docs, page);
		const into = join(
			folder,
			(inDocs.startsWith("..")
				? join("outside", relative(root, page))
				: inDocs
			).replace(/\.md$/, ""),
		);

		let prelude: string[] = [];
		const start = lines.findIndex((line) => line.trim() === "<!-- snippets");
		if (start !== -1) {
			const end = lines.indexOf("-->", start);
			prelude = lines.slice(start + 1, end);
		}

		let index = 0;
		for (let i = 0; i < lines.length; i++) {
			if (!/^\s*```(ts|tsx)\s*$/.test(lines[i]!)) continue;
			const indent = lines[i]!.indexOf("`");
			let end = i + 1;
			while (end < lines.length && lines[end]!.trim() !== "```") end++;
			const skipped = /<!--\s*snippet:\s*skip\s*-->/.test(
				lines.slice(Math.max(0, i - 2), i).join("\n"),
			);
			const body = lines.slice(i + 1, end).map((line) => line.slice(indent));
			const line = i + 2;
			i = end;
			if (skipped) continue;

			const whole = /^\s*import\s/.test(
				body.find((text) => text.trim() && !text.trim().startsWith("//")) ?? "",
			);
			const before = whole ? [] : prelude;
			mkdirSync(into, { recursive: true });
			const file = join(into, `${String(++index).padStart(2, "0")}.ts`);
			// Every snippet is a module, also one without an import or an
			// export.
			writeFileSync(file, [...before, ...body, "export {};", ""].join("\n"));
			snippets.push({
				file,
				page,
				line,
				code: body.join("\n"),
				preludeLines: before.length,
				offset: before.reduce((sum, text) => sum + text.length + 1, 0),
			});
		}

		const support = join(here, "support", relative(docs, dirname(page)));
		if (index && !inDocs.startsWith("..") && existsSync(support)) {
			for (const entry of readdirSync(support, { withFileTypes: true })) {
				if (!entry.isFile()) continue;
				copyFileSync(join(support, entry.name), join(into, entry.name));
			}
		}
	}

	// The entries of the core, by the names that a program imports them by.
	const config = readFileSync(join(core, "tsdown.config.ts"), "utf8");
	const aliases: Record<string, string[]> = {};
	for (const [, entry, file] of config.matchAll(
		/"?([\w-]+)"?: "\.\/(src\/[^"]+)"/g,
	)) {
		aliases[entry === "index" ? "bartokjs" : `bartokjs/${entry}`] = [
			join(core, file!),
		];
	}

	aliases["bartokjs/serve"] = aliases["bartokjs/serve-node"]!;
	// The packages beside the core that the docs use.
	aliases["@bartokjs/ws"] = [join(root, "packages/ws/src/index.ts")];
	aliases["@bartokjs/openapi"] = [join(root, "packages/openapi/src/index.ts")];

	writeFileSync(join(folder, "package.json"), '{ "type": "module" }\n');
	const tsconfig = join(folder, "tsconfig.json");
	writeFileSync(
		tsconfig,
		JSON.stringify(
			{
				extends: join(core, "tsconfig.json"),
				compilerOptions: {
					// What the examples use beside Bartok is this package's to
					// depend on: the modules are inside it.
					typeRoots: [join(here, "node_modules/@types")],
					paths: aliases,
				},
				include: ["**/*.ts"],
				exclude: [],
			},
			null,
			"\t",
		),
	);

	return { folder, tsconfig, pages, snippets };
}
