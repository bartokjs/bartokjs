// The value of a `Content-Disposition` header of a response, with a file
// name in it that any text can be: RFC 6266, and RFC 8187 for the name
// that is not ASCII.

// Characters that no file name has, and that a header cannot have:
// controls and lone surrogates. Written out, as in `safeFileName()`.
// eslint-disable-next-line no-control-regex
const UNSENT = /[\u0000-\u001f\u007f-\u009f\ud800-\udfff]/gu;
// What a client may read in more than one way between the quotes: a
// character that is not ASCII, a quote or a backslash (an escape for some
// and not for others, so that a name could end the quotes for the one and
// say a second name), and a percent sign, which some decode.
const AMBIGUOUS = /[^\x20-\x7e]|["\\%]/gu;
// What `encodeURIComponent()` leaves and RFC 8187 does not.
const LEFT = /['()*]/g;

/**
 * Creates the value of a `Content-Disposition` header, which makes a
 * browser save a response as a file, under a given name.
 *
 * ```ts
 * new BartokResponse(csv, {
 * 	headers: {
 * 		"content-type": "text/csv;charset=UTF-8",
 * 		"content-disposition": contentDisposition("visits.csv"),
 * 	},
 * });
 * ```
 *
 * The name can be any text. A name with a character outside ASCII, a quote,
 * a backslash, or a percent sign is sent twice: as `filename*`, encoded in
 * UTF-8, which every current browser reads, and as a `filename` with `_` in
 * place of each such character, for a client that only reads that one.
 * Control characters are removed.
 *
 * ```ts
 * contentDisposition("report.pdf");
 * // attachment; filename="report.pdf"
 * contentDisposition("año 2026.pdf");
 * // attachment; filename="a_o 2026.pdf"; filename*=UTF-8''a%C3%B1o%202026.pdf
 * contentDisposition("report.pdf", "inline");
 * // inline; filename="report.pdf"
 * ```
 *
 * It does not sanitize the name as a file name: pass a name that a client
 * sent through `safeFileName()` of `bartokjs/forms` first.
 *
 * @param fileName The name to save the file under. Without one, the value
 * is the type alone.
 * @param type `"attachment"` for a download, which is the default, or
 * `"inline"` for a response that the browser displays, and saves under the
 * name when the user asks it to.
 */
export function contentDisposition(
	fileName?: string,
	type: "attachment" | "inline" = "attachment",
): string {
	const name = fileName?.replace(UNSENT, "");
	if (!name) return type;

	const plain = name.replace(AMBIGUOUS, "_");
	const value = `${type}; filename="${plain}"`;
	if (plain === name) return value;

	return `${value}; filename*=UTF-8''${encodeURIComponent(name).replace(
		LEFT,
		(character) => "%" + character.charCodeAt(0).toString(16).toUpperCase(),
	)}`;
}
