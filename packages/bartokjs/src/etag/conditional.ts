import type { RequestHeaders } from "../request.ts";
import { BartokResponse, type SerializedResponse } from "../response.ts";

/**
 * Returns whether the client's copy is current, by the request's tags
 * (`If-None-Match`) or its date (`If-Modified-Since`).
 *
 * A tag is more precise than a date, so the date is only compared when the
 * request has no `If-None-Match`.
 *
 * @param etag The tag of the response that would be sent, as the value of
 * its `ETag` header.
 * @param modified The response's last modification time, in milliseconds.
 * Must be a whole second, since an HTTP date has no finer precision.
 */
export function unchanged(
	asked: RequestHeaders,
	etag: string | undefined,
	modified: number | undefined,
): boolean {
	const tags = asked.get("if-none-match");
	if (tags !== null) return hasTag(tags, etag);

	return (
		modified !== undefined &&
		modified <= httpDate(asked.get("if-modified-since"))
	);
}

// Whether a list of entity tags, as `If-None-Match` has it, has a tag.
// Weak or not makes no difference for this. A `*` is every tag, and also
// that of what has none: it asks whether there is anything at all.
function hasTag(list: string, etag: string | undefined): boolean {
	// What a client sends back is most often the header as it was sent.
	if (list === etag) return true;

	const wanted = etag?.startsWith("W/") ? etag.slice(2) : etag;
	for (const item of list.split(",")) {
		const tag = item.trim();
		if (tag === "*") return true;
		if (wanted === undefined) continue;
		if (tag === wanted || tag === `W/${wanted}`) return true;
	}
	return false;
}

// The time that a date of HTTP says, or `NaN` for what is none. A header
// that is no date is to be ignored, and `Date.parse` takes a good deal for
// a date: `2030` is one for it, and with that a request would be told that
// its copy is good until then. The one form that is taken is the one that
// `Last-Modified` is sent in, which is what a client sends back; the two
// older forms of HTTP are ignored, and get the whole thing.
const HTTP_DATE =
	/^[A-Z][a-z]{2}, \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT$/;

export function httpDate(value: string | null): number {
	return value !== null && HTTP_DATE.test(value) ? Date.parse(value) : NaN;
}

// What is said of a body, which a 304 has none of. Everything else that the
// response would have said is said by the 304 too: a client puts it in the
// place of what its copy said.
const OF_THE_BODY = new Set([
	"content-encoding",
	"content-language",
	"content-length",
	"content-range",
	"content-type",
	"transfer-encoding",
]);

/**
 * Returns the headers of the 304 that replaces a response with these
 * headers, without the headers that describe the body.
 */
export function headersOfNotModified(
	headers: Iterable<readonly [string, string]>,
): [string, string][] {
	const result: [string, string][] = [];
	for (const [name, value] of headers) {
		if (!OF_THE_BODY.has(name)) result.push([name, value]);
	}
	return result;
}

/**
 * Returns the 304 that replaces a response: the response's headers without
 * those that describe the body, and no body. A `BartokResponse` is changed
 * into the 304 in place. The caller must discard the response's original
 * body.
 */
export function notModified(response: SerializedResponse): SerializedResponse {
	if (response instanceof BartokResponse) {
		(response as BartokResponse).status = 304;
		response.body = null;
		response.contentType = undefined;
		const headers = response.headers;
		for (const name of OF_THE_BODY) headers.delete(name);
		return response;
	}

	return new BartokResponse(null, {
		status: 304,
		headers: headersOfNotModified(response.headers.entries()),
	});
}
