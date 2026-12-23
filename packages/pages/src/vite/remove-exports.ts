import { analyze } from "eslint-scope";
import MagicString, { type SourceMap } from "magic-string";
import {
	createFilter,
	parseSync,
	type ESTree,
	type FilterPattern,
	type Plugin,
} from "vite";

/** Exports to remove: the named ones, or all except the named ones. */
export type ExportSelection =
	| { remove: readonly string[]; keep?: undefined }
	| { keep: readonly string[]; remove?: undefined };

export type RemoveExportsOptions = ExportSelection & {
	/**
	 * Modules whose exports are removed: a pattern, or a function that is
	 * called for each file. There is no default, since removing exports from
	 * every module is never intended.
	 */
	include: FilterPattern | ((file: string) => boolean);
	/** Modules among those that are left unchanged. */
	exclude?: FilterPattern;
};

/**
 * Removes exports from modules, along with the code that only they used. For
 * example, the browser's copy of a page then has no `load`, and none of what
 * only `load` imported.
 *
 * ```ts
 * removeExports({ include: /\.page\.tsx$/, remove: ["load"] });
 * removeExports({ include: /\.page\.tsx$/, keep: ["default"] });
 * ```
 *
 * Runs after the other plugins, on their output, which is JavaScript by then.
 * The caller sets the environment that it applies to, with
 * `applyToEnvironment`.
 *
 * See {@link removeExportsFrom} for what is removed.
 */
export function removeExports(options: RemoveExportsOptions): Plugin {
	const { include } = options;
	const filter =
		typeof include === "function"
			? include
			: createFilter(include, options.exclude);
	const selection: ExportSelection =
		options.remove === undefined
			? { keep: options.keep }
			: { remove: options.remove };

	return {
		name: "playground:remove-exports",
		enforce: "post",

		transform(code, id) {
			// What has a query is another thing made of the module (`?raw`,
			// `?url`), but for the queries that only say which version it is.
			const mark = id.indexOf("?");
			const file = mark < 0 ? id : id.slice(0, mark);
			if (mark >= 0 && !/^\?(?:[vt]=[^&]*&?)*$/.test(id.slice(mark))) return;
			if (!filter(file)) return;

			// JSX is all that may be left of what is not JavaScript.
			return removeExportsFrom(code, file, selection, "jsx");
		},
	};
}

export interface RemoveExportsResult {
	code: string;
	map: SourceMap;
}

/**
 * Removes exports from a module's code. Returns `undefined` when there is
 * nothing to remove.
 *
 * - **Removable exports** are declarations (`export function`, `export const`,
 *   `export class`, `export default`), names in a list (`export { a, b as c }`,
 *   with or without `from`), and `export * as`. `export * from` has no names.
 *   It stays with `remove`, and is removed with `keep`.
 * - **Top-level code that only the removed exports used is removed with them**:
 *   imports, functions, classes, and variables, also when they use one another.
 *   An import whose names are all removed is removed entirely, so its module is
 *   not loaded for its side effects. A variable is removed with its
 *   initializer: `const db = connect()` does not run when nothing uses `db` any
 *   more.
 * - **A removed export that is still used stays**, without its `export`.
 * - **Code that was already unused stays as it was**, because it did not serve
 *   an export.
 * - A top-level name is distinguished from a name in an inner function that
 *   shadows it.
 *
 * Types stay as they are. Removing an `enum` or a `namespace` throws, since the
 * function is for code whose TypeScript syntax was already removed.
 *
 * @param file The module's file name, for the source map and the errors, and
 * for the code's language when `lang` is not given.
 * @throws {SyntaxError} For code that cannot be parsed.
 */
export function removeExportsFrom(
	code: string,
	file: string,
	selection: ExportSelection,
	lang?: "js" | "jsx" | "ts" | "tsx",
): RemoveExportsResult | undefined {
	if (!code.includes("export")) return;

	const names = new Set(selection.remove ?? selection.keep);
	const keeping = selection.remove === undefined;
	const selected = (name: string) => names.has(name) !== keeping;

	const parsed = parseSync(file, code, {
		lang,
		sourceType: "module",
		range: true,
		preserveParens: false,
	});
	if (parsed.errors.length > 0) {
		throw new SyntaxError(`${file}: ${parsed.errors[0]!.message}`);
	}

	const s = new MagicString(code);
	const comments = parsed.comments;
	const body = parsed.program.body;

	// `export *` without a name.
	const starred: Unit[] = [];

	const unit = (
		node: { start: number; end: number },
		declared: string[],
		exported: string[],
		root = exported.length > 0,
	): Unit => ({
		start: node.start,
		end: node.end,
		declared,
		exported,
		refs: new Set(),
		root,
		unexported: false,
	});

	// With the comments above it, and the rest of its last line.
	const removeStatement = (index: number, withComments = true) => {
		const node = body[index]!;
		let start = node.start;
		if (withComments) {
			const after = index === 0 ? 0 : body[index - 1]!.end;
			const line = index === 0 ? -1 : code.indexOf("\n", after);
			const first = comments.find(
				(comment) => comment.start > line && comment.start >= after,
			);
			if (first && first.start < start) start = first.start;
		}

		let end = node.end;
		while (code[end] === " " || code[end] === "\t") end++;
		if (code[end] === "\r") end++;
		if (code[end] === "\n") end++;
		s.remove(start, end);
	};

	const slice = (node: { start: number; end: number }) =>
		code.slice(node.start, node.end);

	const tops = body.map((node, index): Top => {
		const top: Top = { start: node.start, end: node.end, units: [] };
		const alone = () => {
			top.units = [unit(node, [], [], true)];
			return top;
		};

		// The variables of a declaration, exported or not.
		const variables = (
			declaration: ESTree.VariableDeclaration,
			exported: boolean,
		) => {
			const declarators = declaration.declarations;
			top.units = declarators.map((declarator) => {
				const declared = namesOf(declarator.id);
				return unit(declarator, declared, exported ? declared : []);
			});

			top.rewrite = (gone) => {
				const states = top.units.map((u) =>
					gone.has(u)
						? "gone"
						: exported && !u.unexported
							? "exported"
							: "plain",
				);
				const was = exported ? "exported" : "plain";
				if (states.every((state) => state === was)) return;
				if (states.every((state) => state === "gone")) {
					removeStatement(index);
				} else if (states.every((state) => state === "plain")) {
					s.remove(node.start, declaration.start);
				} else {
					// A statement for each that stays, in their order.
					s.overwrite(
						node.start,
						node.end,
						declarators
							.flatMap((declarator, i) =>
								states[i] === "gone"
									? []
									: [
											(states[i] === "exported" ? "export " : "") +
												`${declaration.kind} ${slice(declarator)};`,
										],
							)
							.join("\n"),
					);
				}
			};

			return top;
		};

		// A function or a class with a name, exported or not.
		const named = (
			declaration: ESTree.Function | ESTree.Class,
			exported: string[],
		) => {
			const self = unit(node, [declaration.id!.name], exported);
			top.units = [self];
			top.rewrite = (gone) => {
				if (gone.has(self)) removeStatement(index);
				else if (self.unexported) s.remove(node.start, declaration.start);
			};
			return top;
		};

		// The names of a list, each of which can go.
		const list = <Specifier extends { start: number; end: number }>(
			specifiers: readonly Specifier[],
			units: Unit[],
			text: (left: Specifier[]) => string,
			withComments: boolean,
		) => {
			top.units = units;
			top.rewrite = (gone) => {
				const left = specifiers.filter((_, i) => !gone.has(units[i]!));
				if (left.length === specifiers.length) return;
				if (left.length === 0) removeStatement(index, withComments);
				else s.overwrite(node.start, node.end, text(left));
			};
			return top;
		};

		switch (node.type) {
			case "ImportDeclaration": {
				const specifiers = node.specifiers;
				// For what it does, or for its types.
				if (specifiers.length === 0 || node.importKind === "type") {
					return alone();
				}

				return list(
					specifiers,
					specifiers.map((specifier) =>
						unit(
							specifier,
							[specifier.local.name],
							[],
							specifier.type === "ImportSpecifier" &&
								specifier.importKind === "type",
						),
					),
					(left) => {
						const parts: string[] = [];
						const braced: string[] = [];
						for (const specifier of left) {
							if (specifier.type === "ImportDefaultSpecifier") {
								parts.push(specifier.local.name);
							} else if (specifier.type === "ImportNamespaceSpecifier") {
								parts.push(`* as ${specifier.local.name}`);
							} else {
								braced.push(slice(specifier));
							}
						}
						if (braced.length > 0) parts.push(`{ ${braced.join(", ")} }`);
						// From the name of the module on, as it was written.
						return `import ${parts.join(", ")} from ${code.slice(node.source.start, node.end)}`;
					},
					// A comment over the imports is the module's.
					false,
				);
			}

			case "VariableDeclaration":
				// What is disposed of is there for that, and `declare` is a type.
				return node.kind === "using" ||
					node.kind === "await using" ||
					node.declare
					? alone()
					: variables(node, false);

			case "FunctionDeclaration":
			case "ClassDeclaration":
				return node.id && !node.declare ? named(node, []) : alone();

			case "ExportNamedDeclaration": {
				if (node.exportKind === "type") return alone();

				const declaration = node.declaration;
				if (declaration) {
					switch (declaration.type) {
						case "VariableDeclaration":
							return variables(declaration, true);
						case "FunctionDeclaration":
						case "ClassDeclaration":
							return named(declaration, [declaration.id!.name]);
						case "TSEnumDeclaration":
						case "TSModuleDeclaration": {
							const name =
								declaration.id.type === "Identifier"
									? declaration.id.name
									: undefined;
							if (name !== undefined && selected(name)) {
								throw new SyntaxError(
									`${file}: the export \`${name}\` cannot be removed, since it is a TypeScript enum or namespace. Exports can only be removed from code whose TypeScript syntax was already removed`,
								);
							}
							return alone();
						}
						default:
							return alone();
					}
				}

				const specifiers = node.specifiers;
				if (specifiers.length === 0) return alone();

				return list(
					specifiers,
					specifiers.map((specifier) =>
						specifier.exportKind === "type"
							? unit(specifier, [], [], true)
							: unit(specifier, [], [nameOf(specifier.exported)]),
					),
					(left) =>
						`export { ${left.map(slice).join(", ")} }` +
						(node.source
							? ` from ${code.slice(node.source.start, node.end)}`
							: ";"),
					true,
				);
			}

			case "ExportAllDeclaration": {
				if (node.exportKind === "type") return alone();

				// Without a name it has every name of its module, which are not
				// known here.
				const self = node.exported
					? unit(node, [], [nameOf(node.exported)])
					: unit(node, [], [], true);
				if (!node.exported) starred.push(self);
				top.units = [self];
				top.rewrite = (gone) => {
					if (gone.has(self)) removeStatement(index);
				};
				return top;
			}

			case "ExportDefaultDeclaration": {
				const declaration = node.declaration;
				if (
					declaration.type === "TSInterfaceDeclaration" ||
					declaration.type === "TSDeclareFunction"
				) {
					return alone();
				}

				if (
					(declaration.type === "FunctionDeclaration" ||
						declaration.type === "ClassDeclaration") &&
					declaration.id
				) {
					return named(declaration, ["default"]);
				}

				const self = unit(node, [], ["default"]);
				top.units = [self];
				top.rewrite = (gone) => {
					if (gone.has(self)) removeStatement(index);
				};
				return top;
			}

			default:
				return alone();
		}
	});

	const units = tops.flatMap((top) => top.units);
	const declaredBy = new Map<string, Unit[]>();
	for (const u of units) {
		for (const name of u.declared) {
			const list = declaredBy.get(name);
			if (list) list.push(u);
			else declaredBy.set(name, [u]);
		}
	}

	// The unit that a place in the code is in.
	const refer = (position: number, name: string) => {
		let low = 0;
		let high = tops.length - 1;
		while (low < high) {
			const middle = (low + high + 1) >> 1;
			if (tops[middle]!.start <= position) low = middle;
			else high = middle - 1;
		}

		const top = tops[low];
		if (!top) return;
		const inside = top.units.filter(
			(u) => u.start <= position && position < u.end,
		);
		// Between the units of a statement: all of them, to be safe.
		for (const u of inside.length > 0 ? inside : top.units) u.refs.add(name);
	};

	// Who refers to what, with names told apart by their scopes, and a
	// component in JSX as a reference to its name.
	const manager = analyze(parsed.program as never, {
		ecmaVersion: 2022,
		sourceType: "module",
		jsx: true,
	});
	const moduleScope = manager.scopes.find((scope) => scope.type === "module");
	for (const variable of moduleScope?.variables ?? []) {
		if (!declaredBy.has(variable.name)) continue;
		for (const reference of variable.references) {
			const identifier = reference.identifier;
			// The declaration itself, where it gives the variable its value.
			if (variable.identifiers.includes(identifier as never)) continue;
			refer(identifier.range![0], variable.name);
		}
	}

	const reach = (): Set<Unit> => {
		const live = new Set(units.filter((u) => u.root));
		const queue = [...live];
		for (let u = queue.pop(); u; u = queue.pop()) {
			for (const name of u.refs) {
				for (const declaring of declaredBy.get(name) ?? []) {
					if (live.has(declaring)) continue;
					live.add(declaring);
					queue.push(declaring);
				}
			}
		}
		return live;
	};

	// What was there for something before, and is there for nothing after.
	const before = reach();

	// Where names are said to be kept, what has every name goes.
	let changed = keeping && starred.length > 0;
	if (keeping) for (const u of starred) u.root = false;

	for (const u of units) {
		if (u.exported.length === 0) continue;
		const going = u.exported.filter(selected);
		if (going.length === 0) continue;
		if (going.length < u.exported.length) {
			throw new SyntaxError(
				`${file}: the export \`${going[0]!}\` cannot be removed without \`${u.exported.find((name) => !selected(name))!}\`, which is declared in the same destructuring pattern. Declare them separately`,
			);
		}

		u.root = false;
		u.unexported = true;
		changed = true;
	}

	if (!changed) return;

	const after = reach();
	const gone = new Set(units.filter((u) => before.has(u) && !after.has(u)));
	for (const top of tops) top.rewrite?.(gone);

	return {
		code: s.toString(),
		map: s.generateMap({ source: file, hires: "boundary" }),
	};
}

// A statement at the top of the module, and the parts of it that can go by
// themselves: a name of an import, a variable of a declaration.
interface Top {
	start: number;
	end: number;
	units: Unit[];
	rewrite?: (gone: ReadonlySet<Unit>) => void;
}

interface Unit {
	start: number;
	end: number;
	/** Names that it declares at the top level. */
	declared: string[];
	/** Names that it exports. */
	exported: string[];
	/** Top-level names that it refers to. */
	refs: Set<string>;
	/** Whether it stays regardless of what refers to it. */
	root: boolean;
	/** Whether its export is removed. */
	unexported: boolean;
}

function nameOf(node: ESTree.ModuleExportName): string {
	return node.type === "Literal" ? node.value : node.name;
}

/** Returns the names that a binding pattern declares. */
function namesOf(
	pattern: ESTree.BindingPattern | ESTree.BindingRestElement,
): string[] {
	switch (pattern.type) {
		case "Identifier":
			return [pattern.name];
		case "ObjectPattern":
			return pattern.properties.flatMap((property) =>
				property.type === "RestElement"
					? namesOf(property)
					: namesOf(property.value),
			);
		case "ArrayPattern":
			return pattern.elements.flatMap((element) =>
				element ? namesOf(element) : [],
			);
		case "AssignmentPattern":
			return namesOf(pattern.left);
		case "RestElement":
			return namesOf(pattern.argument);
		default:
			return [];
	}
}
