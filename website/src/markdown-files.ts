// The documentation as Markdown at addresses of the site, for a coding
// agent: every page's file at the page's path with `.md` after it, and an
// index of them for each documentation (`llms.txt`). Vite's config runs
// this when the site is built or its development server is asked for one
// of the files, so nothing here is the server's or the browser's: it reads
// the files itself.
import { globSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
	FOLDERS,
	markdownPath,
	markdownUrl,
	ORIGIN,
	pathOfFile,
} from "./doc-paths.ts";

const repository = fileURLToPath(new URL("../..", import.meta.url));

const read = (file: string): string =>
	readFileSync(`${repository}/${file}`, "utf8");

/**
 * The indexes that the packages are published with, each with its path on
 * the site and what the site's copy says of the other one.
 */
const INDEXES = [
	{
		file: "packages/bartokjs/llms.txt",
		at: "/llms.txt",
		also: `Bartok Pages, the metaframework that's built on top of Bartok, has an index of its own: ${ORIGIN}/docs/pages/llms.txt.`,
	},
	{
		file: "packages/pages/llms.txt",
		at: "/docs/pages/llms.txt",
		also: `Bartok, the server framework that an app's server is written with, has an index of its own: ${ORIGIN}/llms.txt.`,
	},
];

// The paragraph of a package's index that says where its links go. The
// site's copy has another in its place.
const RELATIVE = "The links below are relative to this file.";

/**
 * Returns a Markdown file's text with every link and image as a whole
 * URL ({@link markdownUrl}). Code is left as it is, a fenced block and a
 * span alike.
 *
 * @param from Path of the Markdown file in the repository.
 */
export function withWholeLinks(text: string, from: string): string {
	// The fence that a block of code was opened with, while inside one.
	let fence: string | undefined;

	return text
		.split("\n")
		.map((line) => {
			const [, marks] = /^\s*(`{3,}|~{3,})/.exec(line) ?? [];
			if (fence !== undefined) {
				// A block ends with a fence of its own character that is as long
				// as the one that opened it, and has nothing after it.
				if (marks?.startsWith(fence) && line.trim() === marks) {
					fence = undefined;
				}
				return line;
			}
			if (marks !== undefined) {
				fence = marks;
				return line;
			}

			// A span of code, which is skipped, or the target of a link.
			return line.replace(
				/(`+)(?:(?!\1).)*\1|\]\(([^()\s]+)\)/g,
				(match, _ticks: string, url: string | undefined) =>
					url === undefined ? match : `](${markdownUrl(url, from)})`,
			);
		})
		.join("\n");
}

/** Returns the site's copy of a package's index. */
function indexOf({ file, also }: (typeof INDEXES)[number]): string {
	const lines = read(file).split("\n");
	const at = lines.findIndex((line) => line.startsWith(RELATIVE));
	const [, installed] =
		/`(node_modules\/[^`]+)\/docs`/.exec(lines[at] ?? "") ?? [];
	// The build fails when the script that writes the index says it in other
	// words, and the site would have a sentence that is wrong here.
	if (installed === undefined) {
		throw new Error(`${file} has no paragraph that begins "${RELATIVE}"`);
	}

	lines[at] =
		`The links below go to the pages as Markdown: Every page of the documentation on ${ORIGIN} has a Markdown file at its address with \`.md\` after it. ` +
		`The same files are installed with the package, in \`${installed}/docs\`, and this index is \`${installed}/llms.txt\` there. ` +
		`In a project that has the package installed, read the installed files and not these: They match the installed version, and this site describes the latest release.\n\n${also}`;

	return withWholeLinks(lines.join("\n"), file);
}

/**
 * Returns the files, each by its path on the site: the Markdown of every
 * page of the documentation, and the two indexes.
 */
export function markdownFiles(): Map<string, string> {
	const files = new Map<string, string>();

	for (const { folder } of FOLDERS) {
		for (const name of globSync("**/*.md", {
			cwd: `${repository}/${folder}`,
		})) {
			const file = `${folder}/${name.replaceAll("\\", "/")}`;
			const path = pathOfFile(file);
			if (path === undefined) continue;
			files.set(markdownPath(path), withWholeLinks(read(file), file));
		}
	}

	for (const index of INDEXES) files.set(index.at, indexOf(index));

	return files;
}
