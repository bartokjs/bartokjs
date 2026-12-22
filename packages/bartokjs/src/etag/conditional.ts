import type { RequestHeaders } from "../request.ts";
import { BartokResponse, type SerializedResponse } from "../response.ts";

/**
 * Whether a request has what it asks for already, by what it says of its
 * copy: the tag (`If-None-Match`), or the time (`If-Modified-Since`).
 *
 * A tag says more than a date, so the date is only asked where the request
 * has no tag.
 *
 * @param etag The tag of what would be sent, as its `ETag` header has it.
 * @param modified When that was last changed, in milliseconds, of a whole
 * second: a date of HTTP has no more.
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

/** The headers of the 304 that stands for a response with these headers. */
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
 * The 304 that stands for a response: its headers without those that are
 * about the body, and no body. A response of Bartok's own is changed into
 * it. What becomes of the body of the response is the caller's to see to.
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
