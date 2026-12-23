import { createFilter, parseSync, type FilterPattern } from "vite";

/**
 * Which files of the app are one side's alone, by their names: what
 * `routes()` is told as `serverOnly` and `clientOnly`.
 */
export interface SideFiles {
	/**
	 * The files that are the side's alone: patterns, from Vite's root where
	 * they do not begin with `**`.
	 *
	 * @default `**\/*.server.*` for the server, `**\/*.client.*` for the
	 * browser: a file with `.server.` or `.client.` in its name
	 */
	include?: FilterPattern;
	/** The files among those that are left as they are. */
	exclude?: FilterPattern;
}

/** A name that a module exports, and the variable that it is, if it is one. */
export interface ExportedName {
	exported: string;
	local: string | undefined;
}

const SCRIPT = /\.[cm]?[jt]sx?$/;

/**
 * What says of a file whether it is one side's alone.
 *
 * Only a script of the app's own source is ever one: a file of a package
 * may have such a name and mean nothing by it.
 *
 * @param source The folder of the app's source, with its whole path and
 * forward slashes.
 */
export function sideFilter(
	files: SideFiles | false | undefined,
	fallback: string,
	root: string,
	source: string,
): (file: string) => boolean {
	if (files === false) return () => false;

	const matches = createFilter(files?.include ?? fallback, files?.exclude, {
		resolve: root,
	});
	const inside = source.endsWith("/") ? source : source + "/";

	return (file) =>
		file.startsWith(inside) &&
		!file.includes("/node_modules/") &&
		SCRIPT.test(file) &&
		matches(file);
}

/**
 * The names that a module exports.
 *
 * @param file The name of the module, for the errors.
 * @throws {Error} For `export * from`, whose names are in another module.
 * @throws {SyntaxError} For code that cannot be read.
 */
export function exportedNames(
	code: string,
	file: string,
	lang?: "js" | "jsx" | "ts" | "tsx",
): ExportedName[] {
	const parsed = parseSync(file, code, { lang, sourceType: "module" });
	if (parsed.errors.length > 0) {
		throw new SyntaxError(`${file}: ${parsed.errors[0]!.message}`);
	}

	const names: ExportedName[] = [];
	const nameOf = (node: any): string =>
		node.type === "Identifier" ? node.name : node.value;
	// The variables that a pattern makes: `const { a, b: [c] } = …`.
	const declared = (pattern: any): void => {
		if (!pattern) return;
		if (pattern.type === "Identifier") {
			names.push({ exported: pattern.name, local: pattern.name });
		} else if (pattern.type === "ObjectPattern") {
			for (const property of pattern.properties) {
				declared(
					property.type === "RestElement" ? property.argument : property.value,
				);
			}
		} else if (pattern.type === "ArrayPattern") {
			for (const element of pattern.elements) declared(element);
		} else if (pattern.type === "AssignmentPattern") {
			declared(pattern.left);
		} else if (pattern.type === "RestElement") {
			declared(pattern.argument);
		}
	};

	for (const node of parsed.program.body as any[]) {
		if (node.type === "ExportDefaultDeclaration") {
			const declaration = node.declaration;
			names.push({
				exported: "default",
				local:
					declaration.type === "Identifier"
						? declaration.name
						: (declaration.id?.name as string | undefined),
			});
		} else if (node.type === "ExportAllDeclaration") {
			if (node.exportKind === "type") continue;
			if (!node.exported) {
				throw new Error(
					`${file}: \`export * from\` is not allowed in a \`.server\` or a \`.client\` file: the other side gets the file's export names, so they must be written out`,
				);
			}

			names.push({ exported: nameOf(node.exported), local: undefined });
		} else if (node.type === "ExportNamedDeclaration") {
			if (node.exportKind === "type") continue;

			const declaration = node.declaration;
			if (declaration?.type === "VariableDeclaration") {
				for (const declarator of declaration.declarations) {
					declared(declarator.id);
				}
			} else if (declaration?.id) {
				names.push({
					exported: declaration.id.name,
					local: declaration.id.name,
				});
			}

			for (const specifier of node.specifiers ?? []) {
				if (specifier.exportKind === "type") continue;
				names.push({
					exported: nameOf(specifier.exported),
					local: node.source ? undefined : nameOf(specifier.local),
				});
			}
		}
	}

	return names;
}

const NOTHING = "__bartokPagesNothing";

/**
 * A module with the names of another and nothing of it: every export is
 * `undefined`, but for those that are given a value here.
 *
 * @param names The names that the module exports.
 * @param made What some of them are, as code, by their names; and what
 * comes before all of it (imports).
 */
export function namesAlone(
	names: readonly string[],
	note: string,
	made: { values?: ReadonlyMap<string, string>; before?: string } = {},
): string {
	const exports: string[] = [];
	const lines: string[] = [`// ${note}`];
	if (made.before) lines.push(made.before);

	let nothing = false;
	[...new Set(names)].forEach((name, index) => {
		const value = made.values?.get(name);
		let local = NOTHING;
		if (value === undefined) {
			nothing = true;
		} else {
			local = `__bartokPagesMade${index}`;
			lines.push(`const ${local} = ${value};`);
		}

		// A name may be no identifier (`export { a as "b-c" }`), and
		// `default` is none to declare: so each is a name for a variable.
		exports.push(
			`${local} as ${/^[\p{ID_Start}$_][\p{ID_Continue}$]*$/u.test(name) ? name : JSON.stringify(name)}`,
		);
	});

	if (nothing) lines.push(`const ${NOTHING} = undefined;`);
	if (exports.length > 0) lines.push(`export { ${exports.join(", ")} };`);

	return lines.join("\n") + "\n";
}
