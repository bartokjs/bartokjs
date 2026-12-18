import {
	BAD_PARAMETER,
	NOT_FOUND,
	rootOf,
	type Bucket,
	type Entry,
	type FindResult,
	type Node,
	type RouteMatcher,
} from "./route-matcher.ts";

/** What {@link compileRouteMatcher} can be told. */
export interface CompileOptions {
	/**
	 * How long the code of one generated function may get, in characters,
	 * before parts of it are moved into functions of their own. An engine
	 * stops optimizing a function that is too large, so the code for many
	 * routes must not be one function. The default suits the engines that
	 * were measured; there should be no need to change it.
	 */
	functionSize?: number;
}

/**
 * Turns the routes of a matcher into generated code that finds a route as
 * `matcher.find` does, with the same results, and faster.
 *
 * The function is a picture of the routes at the time of the call: routes
 * that are added later are not in it.
 *
 * This is the compiled variant of the engine. It needs `new Function`, so it
 * cannot be used where code may not be generated from strings (Cloudflare
 * Workers, a strict Content-Security-Policy). `RouteMatcher` itself works
 * everywhere.
 */
export function compileRouteMatcher<T>(
	matcher: RouteMatcher<T>,
	options: CompileOptions = {},
): (method: string, path: string) => FindResult<T> {
	const { source, constants } = generate(matcher, options);
	return new Function(
		"NOT_FOUND",
		"BAD",
		"decode",
		"allow",
		"constants",
		source,
	)(NOT_FOUND, BAD_PARAMETER, decode, allow, constants) as (
		method: string,
		path: string,
	) => FindResult<T>;
}

// A piece of generated code. Only `body` can be moved into a function of its
// own; `scope` lists the variables that it uses from around it.
interface Piece {
	before: string;
	body: string;
	after: string;
	scope: string[];
	moved: boolean;
}

/**
 * The generated code, as the body of a function that takes `NOT_FOUND`,
 * `BAD`, `decode`, `allow` and `constants` and returns the finder, and the
 * values that it refers to. Exported for tests and for looking at.
 */
export function generate<T>(
	matcher: RouteMatcher<T>,
	options: CompileOptions = {},
): { source: string; constants: unknown[] } {
	const functionSize = options.functionSize ?? DEFAULT_FUNCTION_SIZE;

	// Values that the generated code refers to, and their names in it.
	const constants: unknown[] = [];
	const constantNames = new Map<unknown, string>();
	const constant = (value: unknown): string => {
		let name = constantNames.get(value);
		if (name === undefined) {
			name = `c${constants.length}`;
			constants.push(value);
			constantNames.set(value, name);
		}
		return name;
	};

	// Functions that parts of the code were moved into.
	let functions = "";
	let functionCount = 0;
	let variables = 0;

	// The variables of the generated code that hold positions in the path and
	// are in scope where code is being written.
	const scope: string[] = [];

	// What a parameter of the route being followed is: a part of the path,
	// between two positions. It is only cut out when a route is found.
	const captures: { start: string; end: string }[] = [];

	const fixed = (code: string): Piece => ({
		before: code,
		body: "",
		after: "",
		scope: [],
		moved: true,
	});

	// Puts pieces of code together. If they are too long for one function,
	// the longest ones are moved into functions of their own and called.
	function assemble(pieces: Piece[]): string {
		let total = 0;
		for (const piece of pieces) total += piece.body.length;

		while (total > functionSize) {
			let longest: Piece | undefined;
			for (const piece of pieces) {
				if (
					!piece.moved &&
					piece.body.length > CALL_SIZE &&
					(!longest || piece.body.length > longest.body.length)
				) {
					longest = piece;
				}
			}
			if (!longest) break;

			const name = `n${functionCount++}`;
			const parameters = [
				"method",
				"path",
				"length",
				"end",
				...longest.scope,
			].join(",");
			functions += `function ${name}(${parameters}){${longest.body}}`;
			total -= longest.body.length;
			// A function that finds nothing gives nothing back.
			longest.body = `const r=${name}(${parameters});if(r!==undefined)return r;`;
			longest.moved = true;
		}

		let code = "";
		for (const piece of pieces) code += piece.before + piece.body + piece.after;
		return code;
	}

	// The routes that end at one place, and what is returned for each. `rest`
	// is where the value of a `{+name}` is in the path: what it is cut out
	// with.
	function bucketCode(bucket: Bucket<T>, rest: string | undefined): string {
		let code = "";
		for (const [method, entry] of bucket) {
			if (method === "") continue;
			code += `if(method===${JSON.stringify(method)}){${found(entry, rest)}}`;
		}
		const any = bucket.get("");
		if (any !== undefined) return code + found(any, rest);
		// The path is right and the method is not: remember what it has.
		return code + `a=allow(a,${constant([...bucket.keys()])});`;
	}

	function found(entry: Entry<T>, rest: string | undefined): string {
		if (entry.result !== undefined) return `return ${constant(entry.result)};`;

		const names = entry.names;
		let values = "";
		let properties = "";
		for (let i = 0; i < captures.length; i++) {
			const { start, end } = captures[i]!;
			// A value is decoded only if it has a %, and if that fails, the
			// request is bad.
			values +=
				`let p${i}=path.slice(${start},${end});` +
				`if(p${i}.indexOf("%")!==-1&&(p${i}=decode(p${i}))===undefined)return BAD;`;
			properties += `${JSON.stringify(names[i])}:p${i},`;
		}
		if (rest !== undefined) {
			properties += `${JSON.stringify(names[captures.length])}:path.slice(${rest}),`;
		}
		return `${values}return{found:true,data:${constant(entry.data)},params:{${properties}}};`;
	}

	// The code for everything that can follow `node`, with the path matched
	// up to `base + offset`. `base` is a variable of the generated code, or
	// nothing where the position is known when the code is written.
	function nodeCode(node: Node<T>, base: string, offset: number): string {
		const pos = position(base, offset);
		const pieces: Piece[] = [];

		if (node.bucket !== undefined) {
			pieces.push(
				fixed(`if(end===${pos}){${bucketCode(node.bucket, undefined)}}`),
			);
		}

		// Literal text. The children start with different characters.
		const statics = node.statics;
		if (statics !== undefined) {
			const many = statics.length > 1;
			if (many) pieces.push(fixed(`switch(path.charCodeAt(${pos})){`));
			for (const child of statics) {
				const prefix = child.prefix;
				const conditions: string[] = [];
				for (let i = many ? 1 : 0; i < prefix.length; i++) {
					conditions.push(
						`path.charCodeAt(${position(base, offset + i)})===${prefix.charCodeAt(i)}`,
					);
				}
				// Slashes at the end of the path are not part of what is
				// matched, and only text that ends in a slash could reach them.
				if (prefix.endsWith("/")) {
					conditions.push(`${position(base, offset + prefix.length)}<=end`);
				}

				// Braces in every case: a body that is moved into a function
				// leaves a declaration behind, which needs a block of its own.
				pieces.push({
					before:
						(many ? `case ${child.first}:` : "") +
						(conditions.length ? `if(${conditions.join("&&")}){` : "{"),
					body: nodeCode(child, base, offset + prefix.length),
					after: "}" + (many ? "break;" : ""),
					scope: scope.slice(),
					moved: false,
				});
			}
			if (many) pieces.push(fixed("}"));
		}

		// Segments with tokens, the ones with more literal text first.
		const dynamics = node.dynamics;
		if (dynamics !== undefined) {
			// Where the segment ends. A slash at the end of the path is at
			// `end`, so a slash that is found is never beyond it.
			const segmentEnd = `e${variables++}`;
			pieces.push(
				fixed(
					`{let ${segmentEnd}=path.indexOf("/",${pos});` +
						`if(${segmentEnd}===-1)${segmentEnd}=end;` +
						`if(${segmentEnd}>${pos}){`,
				),
			);
			scope.push(segmentEnd);
			for (const dynamic of dynamics) {
				pieces.push(dynamicCode(dynamic, base, offset, segmentEnd));
			}
			scope.pop();
			pieces.push(fixed("}}"));
		}

		// The rest of the path, if that is nothing or starts a segment. First
		// the routes with text after the token, which the path has to end
		// with, the longest text first.
		for (const { suffix, bucket } of node.suffixed ?? []) {
			const valueEnd = position("end", -suffix.length);
			const conditions = [
				`${valueEnd}>=${pos}`,
				`(${valueEnd}===${pos}||path.charCodeAt(${pos})===47)`,
			];
			for (let i = 0; i < suffix.length; i++) {
				conditions.push(
					`path.charCodeAt(${position("end", i - suffix.length)})===${suffix.charCodeAt(i)}`,
				);
			}
			// And not from inside a percent-escape.
			if (startsWithHexDigit(suffix)) {
				conditions.push(
					`path.charCodeAt(${position("end", -suffix.length - 1)})!==37`,
					`path.charCodeAt(${position("end", -suffix.length - 2)})!==37`,
				);
			}
			pieces.push(
				fixed(
					`if(${conditions.join("&&")}){${bucketCode(bucket, `${pos},${valueEnd}`)}}`,
				),
			);
		}
		// The matcher has an empty one where every route here has text after
		// its token.
		if (node.rest !== undefined && node.rest.size > 0) {
			pieces.push(
				fixed(
					`if(${pos}===length||path.charCodeAt(${pos})===47){${bucketCode(node.rest, pos)}}`,
				),
			);
		}

		return assemble(pieces);
	}

	function dynamicCode(
		node: Node<T>,
		base: string,
		offset: number,
		segmentEnd: string,
	): Piece {
		const captureMark = captures.length;
		const scopeMark = scope.length;
		let before = "{";
		let blocks = 1;

		// The text after the last token must be at the end of the segment,
		// and leave room before it.
		const suffix = node.suffix;
		const valueEnd = position(segmentEnd, -suffix.length);
		if (suffix !== "") {
			const conditions = [`${valueEnd}>${position(base, offset)}`];
			for (let i = 0; i < suffix.length; i++) {
				conditions.push(
					`path.charCodeAt(${position(segmentEnd, i - suffix.length)})===${suffix.charCodeAt(i)}`,
				);
			}
			// And not inside a percent-escape: the `A` of `%2A` is no `A`.
			if (startsWithHexDigit(suffix)) {
				conditions.push(
					`path.charCodeAt(${position(segmentEnd, -suffix.length - 1)})!==37`,
					`path.charCodeAt(${position(segmentEnd, -suffix.length - 2)})!==37`,
				);
			}
			before += `if(${conditions.join("&&")}){`;
			blocks++;
		}

		// Each text between two tokens is taken where it occurs first, leaving
		// the token before it at least one character. What starts inside a
		// percent-escape is not an occurrence.
		let from = position(base, offset);
		for (const text of node.inner) {
			const at = `f${variables++}`;
			const quoted = JSON.stringify(text);
			before += startsWithHexDigit(text)
				? `let ${at}=path.indexOf(${quoted},${from}+1);` +
					`while(${at}!==-1&&(path.charCodeAt(${at}-1)===37||path.charCodeAt(${at}-2)===37))` +
					`${at}=path.indexOf(${quoted},${at}+1);`
				: `const ${at}=path.indexOf(${quoted},${from}+1);`;
			before += `if(${at}!==-1&&${at}+${text.length}<=${valueEnd}){`;
			blocks++;
			scope.push(at);
			captures.push({ start: from, end: at });
			from = position(at, text.length);
		}
		if (node.inner.length > 0) {
			before += `if(${valueEnd}>${from}){`;
			blocks++;
		}
		captures.push({ start: from, end: valueEnd });

		const piece: Piece = {
			before,
			body: nodeCode(node, segmentEnd, 0),
			after: "}".repeat(blocks),
			scope: scope.slice(),
			moved: false,
		};

		captures.length = captureMark;
		scope.length = scopeMark;
		return piece;
	}

	const code = nodeCode(rootOf(matcher), "", 0);

	// `a` collects the methods for a 405. It is shared by all the functions,
	// which is safe because a lookup runs from start to end without a break.
	const source =
		`const[${constants.map((_, i) => `c${i}`).join(",")}]=constants;` +
		"let a;" +
		functions +
		"return function find(method,path){" +
		"const length=path.length;let end=length;" +
		"while(end>1&&path.charCodeAt(end-1)===47)end--;" +
		"a=undefined;" +
		code +
		"return a===undefined?NOT_FOUND:{found:false,status:405,allow:a.slice()};" +
		"}";

	return { source, constants };
}

// Node 22 gives up first. It optimized one function of 7,600 characters (the
// 28 routes of a small app) and not one of 78,000 (328 routes), where a
// lookup took 330 ns in place of 50. With the code in functions of 1,000 to
// 32,000 characters it was fast again, a little more so with the larger ones.
// This value keeps a small app in one function and stays far from the limit.
const DEFAULT_FUNCTION_SIZE = 8000;

// About what a call to a function that code was moved into takes. Moving
// less than that would make the code longer.
const CALL_SIZE = 80;

// A position in the path, as the generated code writes it.
// Whether literal text could be found at the second or the third character
// of a percent-escape: a path has those as digits and as capitals.
function startsWithHexDigit(text: string): boolean {
	const c = text.charCodeAt(0);
	return (c >= 48 && c <= 57) || (c >= 65 && c <= 70);
}

function position(base: string, offset: number): string {
	if (base === "") return String(offset);
	if (offset === 0) return base;
	return offset > 0 ? `${base}+${offset}` : `${base}-${-offset}`;
}

function decode(value: string): string | undefined {
	try {
		return decodeURIComponent(value);
	} catch {
		return undefined;
	}
}

// Adds the methods of one place to the ones that are known already, in the
// order in which they are met.
function allow(known: string[] | undefined, methods: string[]): string[] {
	if (known === undefined) return methods;
	const all = known.slice();
	for (const method of methods) {
		if (!all.includes(method)) all.push(method);
	}
	return all;
}
