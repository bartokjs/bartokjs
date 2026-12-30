// Type-checks the `ts` snippets of the docs against the source of the
// packages.
//
//   node src/check.ts [file or folder ...]
//
// Without arguments it checks the pages that `snippets.ts` lists.
import { spawnSync } from "node:child_process";
import { join, relative, resolve } from "node:path";
import { root, writeSnippets } from "./snippets.ts";

const { folder, tsconfig, pages, snippets } = writeSnippets(
	process.argv.slice(2),
);

function say(text: string): void {
	process.stdout.write(`${text}\n`);
}

if (!snippets.length) {
	say("No snippets.");
	process.exit(0);
}

const origins = new Map(snippets.map((snippet) => [snippet.file, snippet]));

const tsc = spawnSync(
	join(import.meta.dirname, "../node_modules/.bin/tsc"),
	["-p", tsconfig, "--pretty", "false"],
	{ encoding: "utf8", cwd: folder, shell: process.platform === "win32" },
);

if (tsc.error) throw tsc.error;

let errors = 0;
for (const text of (tsc.stdout + tsc.stderr).split("\n")) {
	const match = /^(.+?)\((\d+),(\d+)\): (.*)$/.exec(text);
	const origin = match && origins.get(resolve(folder, match[1]!));
	if (!match || !origin) {
		if (text.trim()) say(text);
		if (match) errors++;
		continue;
	}

	errors++;
	const page = relative(root, origin.page);
	const line = Number(match[2]) - origin.preludeLines;
	say(
		line < 1
			? `${page}: in the prelude, line ${match[2]}: ${match[4]}`
			: `${page}:${origin.line + line - 1}:${match[3]}: ${match[4]}`,
	);
}

if (!errors && tsc.status !== 0) {
	say(`tsc ended with the status ${tsc.status}.`);
	errors++;
}

say(
	errors
		? `\n${errors} error${errors === 1 ? "" : "s"} in ${snippets.length} snippets of ${pages.length} pages.`
		: `${snippets.length} snippets of ${pages.length} pages: all type-check.`,
);
process.exit(errors ? 1 : 0);
