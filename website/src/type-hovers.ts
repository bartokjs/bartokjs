// The types that the site shows over the names of a snippet, as an editor
// does: what TypeScript says of each name, asked of the modules that
// `tests/docs` writes for the snippets of the docs to check them. Node runs
// this, for a plugin in Vite's config, and no bundle has it. A snippet
// that does not type-check has no types to show.
//
// Not every name has something worth showing, and a type as TypeScript
// prints it is often no help. So:
//
// - A name that is declared outside the snippet, its page's files and the
//   packages (a library's, a global) has nothing.
// - A type is shown when it fits (`LONGEST`). The types of an app and of a
//   client, which are those of every route, do not.
// - A function or a type of the packages has the first paragraph of its
//   documentation, and a function's type only when it is short
//   (`SIGNATURE`).
import { join, relative, sep } from "node:path";
import { isIdentifier, isPropertyAssignment, type Node } from "typescript/ast";
import {
	API,
	DiagnosticCategory,
	SignatureKind,
	SymbolFlags,
	TypeFormatFlags,
	type Checker,
	type Symbol as CheckerSymbol,
} from "typescript/sync";
import { root, writeSnippets } from "../../tests/docs/src/snippets.ts";

export interface Hover {
	/** Where the name begins in the snippet's code. */
	start: number;
	/** Where the name ends. */
	end: number;
	/** The name with its type, as lines of code. */
	type?: string;
	/** What the name's documentation begins with, as text. */
	doc?: string;
}

/**
 * The hovers of every snippet, by the page's path in the repository and
 * then by the snippet's code.
 */
export type Hovers = Record<string, Record<string, Hover[]>>;

// How long a type can be, on one line, to be shown.
const LONGEST = 300;
// The same for a function of the packages.
const SIGNATURE = 100;
// How many type arguments a type can have to be shown with them.
const ARGUMENTS = 4;
// How long the shown part of a symbol's documentation can be, unless its
// first sentence is longer.
const DOC = 220;
// How long an object type can be to stay on one line.
const WIDEST = 48;

// The pages whose snippets are asked: the core's documentation, and the
// repository's readme, whose example the home page shows.
const PAGES = ["packages/bartokjs/docs", "readme.md"];

/**
 * Returns the hovers of the docs' snippets that type-check. A snippet with
 * an error has none: its types would be those of the error.
 */
export function buildHovers(): Hovers {
	// More pages than `tests/docs` checks, most of whose snippets
	// type-check too, in a folder of its own: the checker may be writing
	// its modules.
	const { folder, tsconfig, snippets } = writeSnippets(
		PAGES.map((page) => join(root, page)),
		".snippets-site",
	);

	const api = new API({ cwd: folder });
	try {
		const snapshot = api.createSnapshot({ openProjects: [tsconfig] });
		const project = snapshot.getConfiguredProject(tsconfig);
		if (!project) throw new Error(`No project for ${tsconfig}`);
		const { checker, program } = project;

		// The API's paths have slashes on every system, and are in lower
		// case where the file system does not tell the cases apart.
		const own = `${folder.replaceAll(sep, "/")}/`.toLowerCase();
		const packages = `${root.replaceAll(sep, "/")}/packages/`.toLowerCase();

		const hovers: Hovers = {};
		for (const snippet of snippets) {
			const source = program.getSourceFile(snippet.file);
			if (!source) throw new Error(`No source file ${snippet.file}`);
			if (
				[
					...program.getSyntacticDiagnostics(snippet.file),
					...program.getSemanticDiagnostics(snippet.file),
				].some(({ category }) => category === DiagnosticCategory.Error)
			) {
				continue;
			}

			const from = snippet.offset;
			const to = from + snippet.code.length;
			const names: { start: number; end: number; text: string }[] = [];
			const visit = (node: Node): void => {
				if (isIdentifier(node)) {
					const start = node.getStart(source);
					const { parent } = node;
					// The key of an object literal's property says its value.
					const key = isPropertyAssignment(parent) && parent.name === node;
					if (start >= from && node.end <= to && !key) {
						names.push({ start, end: node.end, text: node.text });
					}
				}

				node.forEachChild(visit);
			};

			visit(source);
			if (!names.length) continue;

			const positions = names.map((name) => name.start);
			const symbols = checker.getSymbolAtPosition(snippet.file, positions);
			const types = checker.getTypeAtPosition(snippet.file, positions);

			const found: Hover[] = [];
			names.forEach((name, index) => {
				let symbol = symbols[index];
				const type = types[index];
				if (!symbol || !type) return;
				if (symbol.flags & SymbolFlags.Alias) {
					symbol = checker.getAliasedSymbol(symbol);
				}

				const files = symbol.declarations.map((declaration) =>
					String(declaration.path).toLowerCase(),
				);
				const ofPackages = files.some((file) => file.startsWith(packages));
				if (!ofPackages && !files.every((file) => file.startsWith(own))) {
					return;
				}

				const whole = withoutPhantoms(
					checker.typeToString(type, undefined, TypeFormatFlags.NoTruncation),
				);
				const printed = withoutLongArguments(whole);
				const callable =
					checker.getSignaturesOfType(type, SignatureKind.Call).length > 0;
				const shown =
					// A function of the packages is its documentation first: its
					// type is mostly type parameters.
					(ofPackages && callable
						? printed === whole && printed.length <= SIGNATURE
						: printed.length <= LONGEST) &&
					printed !== "any" &&
					printed !== name.text &&
					// A module's type is its path on this machine.
					!printed.includes('import("');
				const doc = ofPackages || callable ? docOf(symbol, checker) : undefined;
				if (!shown && doc === undefined) return;

				found.push({
					start: name.start - from,
					end: name.end - from,
					...(shown && { type: `${name.text}: ${broken(printed)}` }),
					...(doc !== undefined && { doc }),
				});
			});

			if (!found.length) continue;
			const page = relative(root, snippet.page).replaceAll(sep, "/");
			(hovers[page] ??= {})[snippet.code] = found;
		}

		// Nothing of this machine is to be on the site.
		const all = JSON.stringify(hovers);
		if (all.toLowerCase().includes(root.toLowerCase())) {
			throw new Error("A hover has a path of this machine in it");
		}

		return hovers;
	} finally {
		api.close();
	}
}

// What a symbol's documentation begins with: its first paragraph, on one
// line, with the names of its links.
function docOf(symbol: CheckerSymbol, checker: Checker): string | undefined {
	const [first = ""] = symbol.getDocumentationComment(checker).split(/\n\s*\n/);
	const text = first
		.replace(/\{@link(?:code|plain)?\s+([^}\s|]+)[^}]*\}/g, "`$1`")
		.replace(/\s+/g, " ")
		.trim()
		// A paragraph that leads to an example, which is not shown.
		.replace(/:$/, ".");

	let doc = "";
	for (const sentence of text.split(/(?<=[.!?])\s+(?=[A-Z`"(])/)) {
		if (doc && doc.length + sentence.length >= DOC) break;
		doc += (doc && " ") + sentence;
	}

	return doc || undefined;
}

// Where the group that a bracket opens ends, and where the next separator
// outside every group is, whichever comes first.
function scan(text: string, from: number, separator: string): number {
	let depth = 0;
	for (let i = from; i < text.length; i++) {
		const char = text[i]!;
		if (char === '"') {
			i = text.indexOf('"', i + 1);
			if (i === -1) break;
		} else if (char === "{" || char === "[" || char === "(") {
			depth++;
		} else if (char === "}" || char === "]" || char === ")") {
			if (--depth === 0 && separator === "") return i;
		} else if (char === separator && depth === 0) {
			return i;
		}
	}

	return text.length;
}

// A context's type without the members that exist for the types alone: a
// parser says what it reads under a key that is a symbol
// (`readonly [TAKES_BODY]?: …`), which no route reads.
function withoutPhantoms(type: string): string {
	let text = type;
	for (;;) {
		const match = /(?:readonly )?\[[A-Z][A-Z0-9_]*\]\??: /.exec(text);
		if (!match) return text;
		const end = scan(text, match.index + match[0].length, ";");
		text = text.slice(0, match.index) + text.slice(end + 1).trimStart();
	}
}

// A type without the type arguments of a type that has many: `App<…>`,
// where the app's type has every route of the app among eight arguments.
function withoutLongArguments(type: string): string {
	// The groups in angle brackets that are open: where each begins, how
	// many commas it has, and how deep in other brackets it is.
	const open: { at: number; commas: number; depth: number }[] = [];
	let depth = 0;
	for (let i = 0; i < type.length; i++) {
		const char = type[i]!;
		const last = open.at(-1);
		if (char === '"') {
			i = type.indexOf('"', i + 1);
			if (i === -1) break;
		} else if (char === "{" || char === "[" || char === "(") {
			depth++;
		} else if (char === "}" || char === "]" || char === ")") {
			depth--;
		} else if (char === "<" && /\w/.test(type[i - 1] ?? "")) {
			open.push({ at: i, commas: 0, depth });
		} else if (char === "," && last?.depth === depth) {
			last.commas++;
		} else if (char === ">" && type[i - 1] !== "=" && last?.depth === depth) {
			open.pop();
			if (last.commas >= ARGUMENTS) {
				return withoutLongArguments(
					`${type.slice(0, last.at)}<…>${type.slice(i + 1)}`,
				);
			}
		}
	}

	return type;
}

// A type with its longer object types on several lines, a member on each.
function broken(type: string, indent = ""): string {
	let out = "";
	for (let i = 0; i < type.length; i++) {
		const char = type[i]!;
		if (char === '"') {
			const end = type.indexOf('"', i + 1);
			if (end === -1) return out + type.slice(i);
			out += type.slice(i, end + 1);
			i = end;
			continue;
		}

		if (char !== "{") {
			out += char;
			continue;
		}

		const end = scan(type, i, "");
		const inside = type.slice(i + 1, end).trim();
		if (end - i <= WIDEST || !inside.includes(";")) {
			out += type.slice(i, end + 1);
			i = end;
			continue;
		}

		const members: string[] = [];
		for (let at = 0; at < inside.length;) {
			const next = scan(inside, at, ";");
			const member = inside.slice(at, next).trim();
			if (member) members.push(member);
			at = next + 1;
		}

		const deeper = `${indent}  `;
		out +=
			"{\n" +
			members
				.map((member) => `${deeper}${broken(member, deeper)};\n`)
				.join("") +
			`${indent}}`;
		i = end;
	}

	return out;
}
