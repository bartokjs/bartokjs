// Server forms, mutations and queries, for the plugin: where they are in
// a module, what they are named, and what a module with them is for the
// server and for the browser.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, posix } from "node:path";
import MagicString, { type SourceMap } from "magic-string";
import { parseSync } from "vite";
import { exportedNames, namesAlone } from "./sides.ts";

/** What a function of the server is: a form's, or one that is called. */
export type Kind = "form" | "mutation" | "query";

/** The functions that make them, as the runtime exports them. */
const FACTORIES: Readonly<Record<string, Kind>> = {
	serverForm: "form",
	serverMutation: "mutation",
	serverQuery: "query",
};
const FACTORY: Readonly<Record<Kind, string>> = {
	form: "serverForm",
	mutation: "serverMutation",
	query: "serverQuery",
};

/**
 * The browser's half of a mutation and of a query: what the client's
 * entry exports it as, and what it is imported as in a module that has
 * one.
 */
const CALLERS = {
	mutation: ["mutation", "__bartokPagesMutation"],
	query: ["query", "__bartokPagesQuery"],
} as const;

/**
 * The export that a module with server forms or mutations has on the
 * server: each of them by its name. The runtime reads it (`FORMS_EXPORT`
 * there).
 */
export const FORMS_EXPORT = "__bartokPagesForms";

/**
 * The export that a module with server forms has for a moment on its way
 * to the browser: what made each of them, so that taking the export away
 * takes away what only they used.
 */
export const GONE_EXPORT = "__bartokPagesGone";

/** A server form or a mutation in the code of a module. */
export interface FoundForm {
	/** The name of the variable. */
	name: string;
	kind: Kind;
	/** Where the call that makes it begins and ends. */
	start: number;
	end: number;
}

/** A server form or a mutation of the app. */
export interface ScannedForm {
	/** Its module: the path from Vite's root, with forward slashes. */
	file: string;
	/** The name of the variable. */
	name: string;
	kind: Kind;
	id: string;
}

/**
 * The name of a server form or of a mutation, in a request and in the
 * written routes: made of the module's path and the variable's name, and
 * saying neither. One of each kind have different names, so that routes
 * that were written for the one do not reach the other.
 */
export function formId(
	file: string,
	name: string,
	kind: Kind = "form",
): string {
	return createHash("sha256")
		.update(file + "#" + name + (kind === "form" ? "" : "#" + kind))
		.digest("hex")
		.slice(0, 10);
}

type Lang = "js" | "jsx" | "ts" | "tsx";

// A value with what TypeScript wraps around it taken off.
function bare(node: any): any {
	let inner = node;
	while (
		inner &&
		(inner.type === "TSAsExpression" ||
			inner.type === "TSSatisfiesExpression" ||
			inner.type === "TSNonNullExpression" ||
			inner.type === "ParenthesizedExpression")
	) {
		inner = inner.expression;
	}

	return inner;
}

/**
 * Finds the server forms and the mutations of a module: each `const` at
 * the top of it whose value is a call of `serverForm` or of
 * `serverMutation`, as imported from the runtime (under that name or
 * another).
 *
 * @param runtime What the library is imported from.
 * @throws {Error} For a call of either that is anywhere else: the plugin
 * could not name it, and the browser would be given its code.
 * @throws {SyntaxError} For code that cannot be read.
 */
export function findServerForms(
	code: string,
	file: string,
	runtime: string,
	lang?: Lang,
): FoundForm[] {
	if (!Object.keys(FACTORIES).some((name) => code.includes(name))) return [];

	const parsed = parseSync(file, code, {
		lang,
		sourceType: "module",
		range: true,
	});
	if (parsed.errors.length > 0) {
		throw new SyntaxError(`${file}: ${parsed.errors[0]!.message}`);
	}

	const body = parsed.program.body as any[];
	const locals = new Map<string, Kind>();
	for (const node of body) {
		if (
			node.type !== "ImportDeclaration" ||
			node.importKind === "type" ||
			node.source.value !== runtime
		) {
			continue;
		}

		for (const specifier of node.specifiers) {
			if (
				specifier.type !== "ImportSpecifier" ||
				specifier.importKind === "type"
			) {
				continue;
			}

			const imported: string =
				specifier.imported.name ?? specifier.imported.value;
			// One of the object's own: `constructor` is no factory.
			if (Object.hasOwn(FACTORIES, imported)) {
				locals.set(specifier.local.name, FACTORIES[imported]!);
			}
		}
	}

	if (locals.size === 0) return [];

	const made = (node: any): any => {
		const call = bare(node);
		return call?.type === "CallExpression" &&
			call.callee.type === "Identifier" &&
			locals.has(call.callee.name)
			? call
			: undefined;
	};

	const found: FoundForm[] = [];
	for (const node of body) {
		const declaration =
			node.type === "ExportNamedDeclaration" ? node.declaration : node;
		if (declaration?.type !== "VariableDeclaration") continue;

		for (const declarator of declaration.declarations) {
			const call = made(declarator.init);
			if (!call) continue;
			const kind = locals.get(call.callee.name)!;
			if (declaration.kind !== "const" || declarator.id.type !== "Identifier") {
				throw new Error(
					`${file}: a ${WHAT[kind]} is the value of a \`const\` with a name`,
				);
			}

			found.push({
				name: declarator.id.name,
				kind,
				start: declarator.init.start,
				end: declarator.init.end,
			});
		}
	}

	// Every call has to be one of those. A name that a function inside
	// uses for something of its own is not told apart: it is a call of
	// that name all the same.
	let calls = 0;
	let stray = "";
	const walk = (node: unknown): void => {
		if (Array.isArray(node)) {
			for (const item of node) walk(item);
		} else if (node && typeof node === "object") {
			const typed = node as { type?: unknown; callee?: any };
			if (
				typed.type === "CallExpression" &&
				typed.callee?.type === "Identifier" &&
				locals.has(typed.callee.name)
			) {
				calls++;
				stray = FACTORY[locals.get(typed.callee.name)!];
			}

			for (const value of Object.values(node)) {
				if (value && typeof value === "object") walk(value);
			}
		}
	};
	walk(body);

	if (calls !== found.length) {
		// Which of the calls it is, is not looked for: the last one's name
		// says what kind of thing the module has.
		throw new Error(
			`${file}: \`${stray}()\` makes the value of a \`const\` at the top of a module, and is called nowhere else: the plugin names what it makes by that, and leaves the name alone to the browser`,
		);
	}

	return found;
}

const WHAT: Readonly<Record<Kind, string>> = {
	form: "server form",
	mutation: "mutation",
	query: "query",
};

export interface TransformResult {
	code: string;
	map: SourceMap;
}

/**
 * A module with server forms, for the server: each form is given its name,
 * and the module exports them by their names.
 *
 * @param fromRoot The module's path from Vite's root, of which the names
 * are made.
 */
export function nameServerForms(
	code: string,
	file: string,
	fromRoot: string,
	runtime: string,
	lang?: Lang,
): TransformResult | undefined {
	const found = findServerForms(code, file, runtime, lang);
	if (found.length === 0) return;

	const s = new MagicString(code);
	const ids = found.map(
		({ name, kind }) => [formId(fromRoot, name, kind), name] as const,
	);
	s.append(
		"\n" +
			ids
				.map(([id, name]) => `${name}.id = ${JSON.stringify(id)};\n`)
				.join("") +
			`export const ${FORMS_EXPORT} = { ${ids
				.map(([id, name]) => `${JSON.stringify(id)}: ${name}`)
				.join(", ")} };\n`,
	);

	return { code: s.toString(), map: s.generateMap({ hires: "boundary" }) };
}

/**
 * A module with server forms, mutations or queries, on its way to the
 * browser: a form is its name alone, a mutation or a query is what asks
 * the server for it, and what made them is in one export (`GONE_EXPORT`),
 * which is to be removed with what only it used.
 *
 * @param calls For the mutations and the queries: what the browser's half
 * of one is imported from, the path that the module's are under, as a
 * pattern, and where that has a parameter, the pages that they are behind
 * (`placeOfCall()` of the routes).
 */
export function stubServerForms(
	code: string,
	file: string,
	fromRoot: string,
	runtime: string,
	lang?: Lang,
	calls: { runtime: string; prefix: string; under?: readonly number[] } = {
		runtime: runtime + "/client",
		prefix: "/",
	},
): TransformResult | undefined {
	const found = findServerForms(code, file, runtime, lang);
	if (found.length === 0) return;

	const s = new MagicString(code);
	const gone: string[] = [];
	const called = new Set<"mutation" | "query">();
	for (const { name, kind, start, end } of found) {
		gone.push(code.slice(start, end));
		const id = JSON.stringify(formId(fromRoot, name, kind));
		if (kind === "form") {
			s.overwrite(start, end, `{ id: ${id} }`);
		} else {
			called.add(kind);
			s.overwrite(
				start,
				end,
				`${CALLERS[kind][1]}(${id}, ${JSON.stringify(calls.prefix)}${
					calls.under ? ", " + JSON.stringify(calls.under) : ""
				})`,
			);
		}
	}

	s.append(`\nexport const ${GONE_EXPORT} = () => [${gone.join(", ")}];\n`);
	// At the end, where nothing moves for it: an import is one wherever it
	// is written.
	if (called.size > 0) {
		s.append(
			`import { ${[...called]
				.sort()
				.map((kind) => CALLERS[kind].join(" as "))
				.join(", ")} } from ${JSON.stringify(calls.runtime)};\n`,
		);
	}

	return { code: s.toString(), map: s.generateMap({ hires: "boundary" }) };
}

/**
 * A module that is the server's alone, by its name, as the browser has
 * it: the names that it exports and nothing of it. A mutation or a query
 * among them is what asks the server, and a form is its name, since those
 * are the browser's to use: everything else is `undefined`.
 *
 * @param calls As for {@link stubServerForms}, made when there is a
 * mutation or a query to write it into.
 */
export function serverOnlyForBrowser(
	code: string,
	file: string,
	fromRoot: string,
	runtime: string,
	lang: Lang | undefined,
	calls: () => { runtime: string; prefix: string; under?: readonly number[] },
): string {
	const names = exportedNames(code, file, lang);
	const found = new Map(
		findServerForms(code, file, runtime, lang).map((form) => [form.name, form]),
	);

	const values = new Map<string, string>();
	const called = new Set<"mutation" | "query">();
	let place: ReturnType<typeof calls> | undefined;
	for (const { exported, local } of names) {
		const form = local === undefined ? undefined : found.get(local);
		if (!form) continue;

		const id = JSON.stringify(formId(fromRoot, form.name, form.kind));
		if (form.kind === "form") {
			values.set(exported, `{ id: ${id} }`);
			continue;
		}

		called.add(form.kind);
		place ??= calls();
		values.set(
			exported,
			`${CALLERS[form.kind][1]}(${id}, ${JSON.stringify(place.prefix)}${
				place.under ? ", " + JSON.stringify(place.under) : ""
			})`,
		);
	}

	return namesAlone(
		names.map((name) => name.exported),
		`${fromRoot} is the server's alone, as its name says: the browser has its names, and of what it is only what asks the server.`,
		{
			values,
			before:
				called.size > 0
					? `import { ${[...called]
							.sort()
							.map((kind) => CALLERS[kind].join(" as "))
							.join(", ")} } from ${JSON.stringify(place!.runtime)};`
					: "",
		},
	);
}

const SCRIPT = /\.[cm]?[jt]sx?$/;

interface Seen {
	mtimeMs: number;
	size: number;
	forms: readonly { name: string; kind: Kind }[];
}

/** What finds the server forms of an app. */
export interface ServerFormScanner {
	/** The server forms of every module. */
	scan(): ScannedForm[];
	/**
	 * Whether a module has other server forms than at the last scan, by
	 * their names: a file that was edited, added or removed.
	 *
	 * @param file The module's path from Vite's root.
	 */
	stale(file: string): boolean;
}

/**
 * Makes what finds the server forms of an app: of every module in a folder
 * and in the folders inside it. A module is read again only when it is
 * another than it was.
 *
 * @param root Vite's root.
 * @param dir The folder, from the root.
 */
export function serverFormScanner(
	root: string,
	dir: string,
	runtime: string,
): ServerFormScanner {
	const seen = new Map<string, Seen>();

	const visit = (folder: string, into: ScannedForm[]): void => {
		let entries;
		try {
			entries = readdirSync(join(root, folder), { withFileTypes: true });
		} catch {
			return;
		}

		entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
		for (const entry of entries) {
			const { name } = entry;
			if (name.startsWith(".") || name === "node_modules") continue;

			const file = posix.join(folder, name);
			if (entry.isDirectory()) {
				visit(file, into);
				continue;
			}

			if (!SCRIPT.test(name) || /\.d\.[cm]?ts$/.test(name)) continue;

			const path = join(root, file);
			let stat;
			try {
				stat = statSync(path);
			} catch {
				continue;
			}

			let known = seen.get(file);
			if (
				!known ||
				known.mtimeMs !== stat.mtimeMs ||
				known.size !== stat.size
			) {
				known = {
					mtimeMs: stat.mtimeMs,
					size: stat.size,
					forms: findServerForms(readFileSync(path, "utf8"), file, runtime).map(
						({ name, kind }) => ({ name, kind }),
					),
				};
				seen.set(file, known);
			}

			for (const { name, kind } of known.forms) {
				into.push({ file, name, kind, id: formId(file, name, kind) });
			}
		}
	};

	const scan = () => {
		const found: ScannedForm[] = [];
		visit(dir, found);

		const byId = new Map<string, ScannedForm>();
		for (const form of found) {
			const other = byId.get(form.id);
			if (other) {
				throw new Error(
					`\`${other.name}\` of ${other.file} and \`${form.name}\` of ${form.file} would have the same name for the server (${form.id}): one of the two has to be called something else`,
				);
			}

			byId.set(form.id, form);
		}

		return found;
	};

	return {
		scan,
		stale(file) {
			if (!SCRIPT.test(file) || !(file + "/").startsWith(dir + "/")) {
				return false;
			}

			const before = seen.get(file)?.forms ?? [];
			let now: readonly { name: string; kind: Kind }[];
			try {
				now = findServerForms(
					readFileSync(join(root, file), "utf8"),
					file,
					runtime,
				);
			} catch (error) {
				// Gone, which is a change if it had any. A file that cannot be
				// read as code is in the middle of being written.
				if ((error as { code?: string }).code !== "ENOENT") return false;
				now = [];
			}

			return (
				now.length !== before.length ||
				now.some(
					(n, i) => n.name !== before[i]!.name || n.kind !== before[i]!.kind,
				)
			);
		},
	};
}
