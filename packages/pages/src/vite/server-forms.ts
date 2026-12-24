// Server forms, mutations and queries, for the plugin: where they are in
// a module, what they are named, and what a module with them is for the
// server and for the browser.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, posix } from "node:path";
import MagicString, { type SourceMap } from "magic-string";
import { parseSync } from "vite";
import { exportedNames, namesAlone } from "./sides.ts";

/** Kind of a server function: a server form, a mutation, or a query. */
export type Kind = "form" | "mutation" | "query";

/**
 * The functions that create each kind, by their names in the runtime's exports.
 */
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
 * The browser's halves of a mutation and a query: the name that the client
 * entry exports each as, and the name that a module with one imports it as.
 */
const CALLERS = {
	mutation: ["mutation", "__bartokPagesMutation"],
	query: ["query", "__bartokPagesQuery"],
} as const;

/**
 * The name of the export that a module with server functions has on the server,
 * with each server function by its name. The runtime reads it (`FORMS_EXPORT`
 * there).
 */
export const FORMS_EXPORT = "__bartokPagesForms";

/**
 * The name of a temporary export of a module with server functions, on its way
 * to the browser. It has the original value of each, so that removing the
 * export also removes the code that only they used.
 */
export const GONE_EXPORT = "__bartokPagesGone";

/** A server function in a module's code. */
export interface FoundForm {
	/** The variable's name. */
	name: string;
	kind: Kind;
	/** The offsets where the call that creates it begins and ends. */
	start: number;
	end: number;
	/** Its option `id`. */
	id?: string;
	/** The date of its option `keepUntil`, `YYYY-MM-DD`. */
	keepUntil?: string;
}

/** A server function of the app. */
export interface ScannedForm {
	/** Its module's path from Vite's root, with forward slashes. */
	file: string;
	/** The variable's name. */
	name: string;
	kind: Kind;
	id: string;
	/** Whether the ID is the function's option `id`, and no hash. */
	named?: true;
	/** The date of its option `keepUntil`, `YYYY-MM-DD`. */
	keepUntil?: string;
}

/**
 * Returns the ID of a server function that has no `id` of its own, which
 * requests and the generated routes use. The ID is a hash of the module's
 * path and the variable's name, and reveals neither. The same variable gets
 * a different ID for each kind, so that the routes that were generated for
 * one kind do not reach another.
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
 * Finds the server forms, the mutations, and the queries of a module: each
 * top-level `const` whose value is a call to `serverForm`, `serverMutation`, or
 * `serverQuery`, as imported from the runtime (under that name or another).
 *
 * @param runtime The specifier that the library is imported from.
 * @throws {Error} For a call to one of them anywhere else. The plugin could not
 * name it, and the browser would get its code.
 * @throws {SyntaxError} For code that cannot be parsed.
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
					`${file}: a ${WHAT[kind]} must be assigned to a \`const\` with a name`,
				);
			}

			const options = optionsOf(call, file, declarator.id.name);
			found.push({
				name: declarator.id.name,
				kind,
				start: declarator.init.start,
				end: declarator.init.end,
				...options,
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
			`${file}: \`${stray}()\` can only be called as the value of a \`const\` at the top level of a module: the plugin identifies the result by the name of the \`const\``,
		);
	}

	return found;
}

// What the plugin reads of the options of such a call. The options are the
// last argument, after the handler.
function optionsOf(
	call: any,
	file: string,
	name: string,
): Pick<FoundForm, "id" | "keepUntil"> {
	const last = call.arguments.length > 1 ? bare(call.arguments.at(-1)) : null;
	if (last?.type !== "ObjectExpression") return {};

	const read = (
		option: "id" | "keepUntil",
		valid: (value: string) => boolean,
		what: string,
	) => {
		const property = last.properties.find(
			(property: any) =>
				property.type === "Property" &&
				!property.computed &&
				(property.key.name ?? property.key.value) === option,
		);
		if (!property) return {};

		const value: unknown = bare(property.value)?.value;
		if (typeof value !== "string" || !valid(value)) {
			throw new Error(`${file}: \`${option}\` of \`${name}\` must be ${what}`);
		}

		return { [option]: value };
	};

	return {
		...read(
			"id",
			(id) => /^[\w-]+$/.test(id),
			`letters, digits, "-", and "_", written as a string literal`,
		),
		...read(
			"keepUntil",
			isDate,
			`a date, written as a string literal: "YYYY-MM-DD"`,
		),
	};
}

/** Returns a server function's ID: its own (`id`), or the one made for it. */
function idOf(
	form: Pick<FoundForm, "id" | "name" | "kind">,
	fromRoot: string,
): string {
	return form.id ?? formId(fromRoot, form.name, form.kind);
}

/**
 * Returns whether the browser's code uses a server function, which it names by
 * its ID.
 *
 * A hash is nowhere else. An ID of the app's own may be a word that the code
 * also has for something else, so only a string that is the ID counts.
 */
export function isUsedIn(
	chunks: readonly string[],
	{ id, named }: Pick<ScannedForm, "id" | "named">,
): boolean {
	return chunks.some((code) =>
		named
			? [`"`, `'`, "`"].some((quote) => code.includes(quote + id + quote))
			: code.includes(id),
	);
}

// `2027-02-30` is read as a day of March by some, and is refused here.
function isDate(value: string): boolean {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
	const date = new Date(value + "T00:00:00Z");
	return !isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

const A_DAY = 24 * 60 * 60 * 1000;

/**
 * Returns whether the day of a server function's `keepUntil` is over, in UTC.
 */
export function isPastKeeping(
	made: ScannedForm,
	now: number = Date.now(),
): boolean {
	return (
		made.keepUntil !== undefined && now >= Date.parse(made.keepUntil) + A_DAY
	);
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
 * Transforms a module with server functions for the server. Sets the name of
 * each server function (`id`), and exports all of them by name.
 *
 * @param fromRoot The module's path from Vite's root, from which the names are
 * made.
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
	const ids = found.map((form) => [idOf(form, fromRoot), form.name] as const);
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
 * Transforms a module with server functions for the browser. A server form
 * becomes its name alone (`{ id }`), and a mutation or a query becomes the
 * function that sends a request to the server. That function is marked as
 * pure, so a build leaves out the one that nothing uses, with its ID: the
 * server build only has the server functions whose IDs are in the client
 * build. The original values are moved
 * into one export (`GONE_EXPORT`), which `removeExports()` then removes, along
 * with the code that only it used.
 *
 * @param calls For the mutations and the queries: the module that the browser's
 * halves are imported from (`runtime`), the path pattern that the module's
 * server functions are under (`prefix`), and, when that path has a parameter,
 * the pages that they are behind (`under`, from `placeOfCall()` in
 * `routes.ts`).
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
	for (const form of found) {
		const { kind, start, end } = form;
		gone.push(code.slice(start, end));
		const id = JSON.stringify(idOf(form, fromRoot));
		if (kind === "form") {
			s.overwrite(start, end, `{ id: ${id} }`);
		} else {
			called.add(kind);
			s.overwrite(
				start,
				end,
				`/* @__PURE__ */ ${CALLERS[kind][1]}(${id}, ${JSON.stringify(calls.prefix)}${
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
 * Returns the browser's copy of a server-only file: the file's export names,
 * and none of its code. A mutation or a query among the exports becomes the
 * function that sends a request to the server, and a server form becomes its
 * name, since the browser uses those. Every other export is `undefined`.
 *
 * @param calls As for {@link stubServerForms}. Only called when the module has
 * a mutation or a query.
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

		const id = JSON.stringify(idOf(form, fromRoot));
		if (form.kind === "form") {
			values.set(exported, `{ id: ${id} }`);
			continue;
		}

		called.add(form.kind);
		place ??= calls();
		values.set(
			exported,
			`/* @__PURE__ */ ${CALLERS[form.kind][1]}(${id}, ${JSON.stringify(place.prefix)}${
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
	forms: readonly Omit<FoundForm, "start" | "end">[];
}

/** A scanner that finds an app's server functions. */
export interface ServerFormScanner {
	/** Returns the server functions of every module. */
	scan(): ScannedForm[];
	/**
	 * Returns whether a module's server functions differ from the last scan, by
	 * name and kind, after the file was edited, added, or removed.
	 *
	 * @param file The module's path from Vite's root.
	 */
	stale(file: string): boolean;
}

/**
 * Creates a scanner that finds the server functions of every module in a folder
 * and in the folders inside it. A module is read again only when its file's
 * modification time or size changed.
 *
 * @param root Vite's root.
 * @param dir The folder, as a path from the root.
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
						({ name, kind, id, keepUntil }) => ({
							name,
							kind,
							...(id !== undefined && { id }),
							...(keepUntil !== undefined && { keepUntil }),
						}),
					),
				};
				seen.set(file, known);
			}

			for (const form of known.forms) {
				into.push({
					...form,
					file,
					id: idOf(form, file),
					...(form.id !== undefined && { named: true as const }),
				});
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
					`\`${other.name}\` of ${other.file} and \`${form.name}\` of ${form.file} would have the same ID on the server (${form.id}): ${
						other.named || form.named
							? "give one of them another `id`"
							: "rename one of them"
					}`,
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
			let now: Seen["forms"];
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
					(n, i) =>
						n.name !== before[i]!.name ||
						n.kind !== before[i]!.kind ||
						n.id !== before[i]!.id,
				)
			);
		},
	};
}
