// Reads `CHANGELOG.md`, which the package includes. A version's notes are
// written there before the version is published, and the GitHub release
// has the same text.
//
//     node scripts/changelog.ts 0.17.0    prints that version's notes, for
//                                         the GitHub release
//     node scripts/changelog.ts --check   fails if the file is out of order
//
// The first mode fails when the file has no notes for the version: the
// publish workflow runs it before it publishes.
import { readFileSync } from "node:fs";
import { join } from "node:path";

const BREAKING = "### Breaking changes";
// The heading after the versions' notes.
const LAST = "## Earlier versions";

interface Line {
	text: string;
	/** Whether the line is in a fenced block of code, or is a fence. */
	code: boolean;
}

const file = join(import.meta.dirname, "..", "CHANGELOG.md");

/** Each version's lines, without its heading, in the file's order. */
const versions = new Map<string, Line[]>();
/** The versions that the table at the top names. */
const listed: string[] = [];
/** The headings of a version's level that name no version. */
const others: string[] = [];

let current: Line[] | undefined;
// The fence that a block of code was opened with, while inside one.
let fence: string | undefined;

for (const text of readFileSync(file, "utf8").split("\n")) {
	const [, marks] = /^\s*(`{3,}|~{3,})/.exec(text) ?? [];
	let code = true;
	if (fence !== undefined) {
		if (marks?.startsWith(fence) && text.trim() === marks) fence = undefined;
	} else if (marks !== undefined) {
		fence = marks;
	} else {
		code = false;
	}

	if (!code && text.startsWith("## ")) {
		const [, version] =
			/^## (\d+\.\d+\.\d+\S*) \(\d{4}-\d\d-\d\d\)$/.exec(text) ?? [];
		// A heading that names no version ends the versions' notes.
		current = version === undefined ? undefined : [];
		if (version !== undefined && current) versions.set(version, current);
		else others.push(text);
		continue;
	}

	if (versions.size === 0) {
		const [, version] = /^\| (\d+\.\d+\.\d+\S*) +\|/.exec(text) ?? [];
		if (version !== undefined) listed.push(version);
	}

	current?.push({ text, code });
}

/** Compares two versions, for a sort with the newest first. */
function newestFirst(a: string, b: string): number {
	return b.localeCompare(a, undefined, { numeric: true });
}

/** The headings of a version's notes. */
function headingsOf(notes: Line[]): string[] {
	return notes
		.filter((line) => !line.code && /^#+ /.test(line.text))
		.map((line) => line.text);
}

function check(): string[] {
	const problems: string[] = [];
	const names = [...versions.keys()];

	if (names.join() !== [...names].sort(newestFirst).join()) {
		problems.push("The versions must be in order, with the newest first.");
	}
	if (listed.join() !== [...listed].sort(newestFirst).join()) {
		problems.push("The table's rows must be in order, with the newest first.");
	}

	for (const [name, notes] of versions) {
		const headings = headingsOf(notes);
		const breaking = headings.includes(BREAKING);

		if (breaking && headings[0] !== BREAKING) {
			problems.push(`${name} must have its breaking changes first.`);
		}
		if (breaking && !listed.includes(name)) {
			problems.push(
				`${name} has breaking changes. Add it to the table at the top.`,
			);
		}
		if (!breaking && listed.includes(name)) {
			problems.push(
				`The table at the top names ${name}, which has no "${BREAKING}" heading.`,
			);
		}

		const wrong = headings.find((heading) => !heading.startsWith("### "));
		if (wrong !== undefined) {
			problems.push(
				`${name} has the heading "${wrong}". A heading under a version must begin with "### ".`,
			);
		}
	}

	for (const heading of others) {
		if (heading !== LAST) {
			problems.push(
				`"${heading}" names no version. A version's heading is written as "## 0.17.0 (2027-01-05)", and a heading under it begins with "### ".`,
			);
		}
	}

	for (const name of listed) {
		if (!versions.has(name)) {
			problems.push(`The table at the top names ${name}, which has no notes.`);
		}
	}

	return problems;
}

const [argument] = process.argv.slice(2);

if (argument === "--check") {
	const problems = check();
	if (problems.length) {
		console.error(`CHANGELOG.md:\n${problems.join("\n")}`);
		process.exit(1);
	}
} else {
	const notes = argument === undefined ? undefined : versions.get(argument);
	if (notes === undefined) {
		console.error(
			`CHANGELOG.md has no notes for ${argument ?? "a version that was not given"}. Add a heading such as "## 0.17.0 (2027-01-05)" above the last version's, with the notes under it.`,
		);
		process.exit(1);
	}

	// A release has the version as its title, so its headings are one level
	// further out than the file's.
	const text = notes
		.map((line) =>
			!line.code && line.text.startsWith("###")
				? line.text.slice(1)
				: line.text,
		)
		.join("\n")
		.trim();
	process.stdout.write(`${text}\n`);
}
