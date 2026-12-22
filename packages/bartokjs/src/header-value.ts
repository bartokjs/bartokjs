// The values of headers, taken apart: one value with its parameters, and a
// list of them.

/** A header's value with parameters, such as a content type, taken apart. */
export interface ParsedHeaderValue {
	/** What is before the first `;`, in lower case. */
	value: string;
	/** The parameters, with their names in lower case. The first one wins. */
	parameters: Map<string, string>;
}

/**
 * Takes apart a header's value that has parameters: `Content-Type` and
 * `Content-Disposition`.
 *
 * A value in quotes ends at the next quote, as the Fetch standard reads the
 * names of a form: a backslash escapes nothing.
 *
 * It takes what it can of a value that is not well formed. With `strict`
 * it gives `undefined` for one that another reader could take apart in
 * another way: a parameter that comes twice, text between a closing quote
 * and the next `;`, a quote in a value that does not start with one, a
 * quote that is not closed, and what is between two `;` without a `=`.
 */
export function parseHeaderValue(
	header: string,
	strict?: false,
): ParsedHeaderValue;
export function parseHeaderValue(
	header: string,
	strict: boolean,
): ParsedHeaderValue | undefined;
export function parseHeaderValue(
	header: string,
	strict = false,
): ParsedHeaderValue | undefined {
	const parameters = new Map<string, string>();
	const first = header.indexOf(";");
	const value = (first === -1 ? header : header.slice(0, first))
		.trim()
		.toLowerCase();

	let i = first === -1 ? header.length : first + 1;
	while (i < header.length) {
		const equals = header.indexOf("=", i);
		if (equals === -1) {
			// Blanks after the last `;` say nothing.
			if (strict && header.slice(i).trim() !== "") return undefined;
			break;
		}

		const name = header.slice(i, equals).trim().toLowerCase();
		// The `=` belongs to a later parameter.
		if (strict && name.includes(";")) return undefined;
		let parameter: string;

		if (header[equals + 1] === '"') {
			const close = header.indexOf('"', equals + 2);
			if (close === -1) {
				if (strict) return undefined;
				break;
			}
			parameter = header.slice(equals + 2, close);
			const next = header.indexOf(";", close + 1);
			const end = next === -1 ? header.length : next;
			if (strict && header.slice(close + 1, end).trim() !== "") {
				return undefined;
			}
			i = end + 1;
		} else {
			const next = header.indexOf(";", equals + 1);
			const end = next === -1 ? header.length : next;
			parameter = header.slice(equals + 1, end).trim();
			if (strict && parameter.includes('"')) return undefined;
			i = end + 1;
		}

		if (name === "") continue;
		if (!parameters.has(name)) parameters.set(name, parameter);
		else if (strict) return undefined;
	}

	return { value, parameters };
}

/**
 * Takes apart a header's value that is a list, as `Accept` and
 * `Accept-Language` are: the items between the commas that are not in
 * quotes, each as `parseHeaderValue` gives it. An item with nothing in it
 * is left out.
 *
 * ```ts
 * parseHeaderList("text/html, application/json;q=0.9");
 * // [
 * //   { value: "text/html", parameters: Map {} },
 * //   { value: "application/json", parameters: Map { "q" => "0.9" } },
 * // ]
 * ```
 */
export function parseHeaderList(
	header: string | null | undefined,
): ParsedHeaderValue[] {
	const items: ParsedHeaderValue[] = [];
	if (!header) return items;

	let start = 0;
	let quoted = false;
	for (let i = 0; i <= header.length; i++) {
		const code = i === header.length ? COMMA : header.charCodeAt(i);
		if (code === QUOTE) quoted = !quoted;
		// A quote that is not closed holds no comma back at the end.
		if (code !== COMMA || (quoted && i < header.length)) continue;

		const item = parseHeaderValue(header.slice(start, i));
		if (item.value !== "" || item.parameters.size > 0) items.push(item);
		start = i + 1;
	}

	return items;
}

const COMMA = 44;
const QUOTE = 34;
