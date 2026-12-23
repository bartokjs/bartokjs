// The values of headers, taken apart: one value with its parameters, and a
// list of them.

/** A parsed header value with parameters, such as a content type. */
export interface ParsedHeaderValue {
	/** The part before the first `;`, in lowercase. */
	value: string;
	/**
	 * The parameters, with lowercase names. Of two parameters with the same
	 * name, the first one wins.
	 */
	parameters: Map<string, string>;
}

/**
 * Parses a header value that has parameters, such as `Content-Type` and
 * `Content-Disposition`.
 *
 * A quoted value ends at the next quote, as in the Fetch standard's parsing
 * of form field names. A backslash does not escape anything.
 *
 * Parses as much as it can of a malformed value. With `strict`, returns
 * `undefined` for a value that another parser could read differently: a
 * duplicate parameter, text between a closing quote and the next `;`, a
 * quote in an unquoted value, an unclosed quote, and text between two `;`
 * without a `=`.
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
 * Parses a header value that is a list, such as `Accept` and
 * `Accept-Language`. Returns the items between the commas outside quotes,
 * each parsed by `parseHeaderValue()`. Empty items are left out.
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
