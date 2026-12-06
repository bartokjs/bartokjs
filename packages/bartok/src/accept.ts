// Content negotiation: which of the forms that a server has of something a
// client would rather have, by its `Accept` and `Accept-Language` headers.
// RFC 9110, 12.5.

import { parseHeaderList, type ParsedHeaderValue } from "./header-value.ts";

/**
 * What a negotiation gives: one of the values that were offered, or
 * `undefined` when the client takes none of them and nothing was offered
 * for that case under `"*"`.
 */
export type Negotiated<Offered extends Record<string, unknown>> =
	| Offered[keyof Offered]
	| (Offered extends { "*": unknown } ? never : undefined);

/**
 * Chooses among media types by the `Accept` header of a request: the one
 * that the client wants most of those that are offered.
 *
 * ```ts
 * app.get("/notes/{id}", (ctx) => {
 * 	const note = find(ctx.params.id);
 * 	const respond = accept(ctx.request.headers.get("accept"), {
 * 		"text/html": () => html(page(note)),
 * 		"application/json": () => json(note),
 * 		"*": () => text("Not acceptable", { status: 406 }),
 * 	});
 * 	return respond();
 * });
 * ```
 *
 * - Each offered type has the quality of the most exact range of the header
 *   that it matches: `text/html` before `text/*` before the range for every type. A range with
 *   `q=0` says that the client does not take what it matches.
 * - The type with the highest quality is chosen, and among equals the one
 *   that was offered first: so the order of what is offered is the server's
 *   own preference.
 * - Without a header every type is as good as another, and the first is
 *   chosen.
 * - `"*"` is not a type: it is what is given when the client takes none of
 *   the types.
 *
 * A response that depends on this says `vary: accept`.
 *
 * @param header The value of the `Accept` header.
 * @param offered What there is for each media type, and for `"*"`.
 */
export function accept<const Offered extends Record<string, unknown>>(
	header: string | null | undefined,
	offered: Offered,
): Negotiated<Offered> {
	return negotiate(header, offered, mediaRangeFit);
}

/**
 * Chooses among languages by the `Accept-Language` header of a request.
 *
 * ```ts
 * const greeting = acceptLanguage(ctx.request.headers.get("accept-language"), {
 * 	en: "Hello!",
 * 	fr: "Bonjour !",
 * 	"pt-BR": "Olá!",
 * 	"*": "Hello!",
 * });
 * ```
 *
 * A range of the header matches an offered language when it is that
 * language, or begins it: `en` matches `en-US`. A language is also chosen
 * for a range that is more exact than it, when nothing better is offered:
 * `pt` for a client that asks for `pt-BR` alone. Letters are the same in
 * either case. The rest is as for `accept`: the most exact range gives an
 * offered language its quality, `q=0` refuses, the highest quality is
 * chosen and the first that was offered among equals, and `"*"` is what is
 * given when the client takes none.
 *
 * A response that depends on this says `vary: accept-language`.
 *
 * @param header The value of the `Accept-Language` header.
 * @param offered What there is for each language, and for `"*"`.
 */
export function acceptLanguage<const Offered extends Record<string, unknown>>(
	header: string | null | undefined,
	offered: Offered,
): Negotiated<Offered> {
	return negotiate(header, offered, languageRangeFit);
}

// How well a range of the header fits what is offered: 0 for not at all,
// and more for a more exact fit.
type Fit = (range: ParsedHeaderValue, offered: ParsedHeaderValue) => number;

function negotiate<Offered extends Record<string, unknown>>(
	header: string | null | undefined,
	offered: Offered,
	fit: Fit,
): Negotiated<Offered> {
	const ranges = parseHeaderList(header);

	let best: string | undefined;
	let bestQuality = 0;
	for (const name in offered) {
		if (name === "*") continue;

		// No header, or one with nothing in it, takes everything.
		let quality = ranges.length === 0 ? 1 : 0;
		let closest = 0;
		const candidate = parseHeaderList(name)[0];
		if (!candidate) continue;
		for (const range of ranges) {
			const closeness = fit(range, candidate);
			if (closeness === 0 || closeness < closest) continue;
			// Of two ranges that fit as well, the one that wants it more.
			const wanted = qualityOf(range);
			if (closeness > closest || wanted > quality) {
				closest = closeness;
				quality = wanted;
			}
		}

		if (quality > bestQuality) {
			best = name;
			bestQuality = quality;
		}
	}

	return (
		best === undefined ? offered["*"] : offered[best]
	) as Negotiated<Offered>;
}

// The weight of a range, from 0 to 1. One that cannot be read is 1, as one
// that is left out.
function qualityOf(range: ParsedHeaderValue): number {
	const q = range.parameters.get("q");
	if (q === undefined) return 1;
	const quality = Number(q);
	return Number.isNaN(quality) || q === ""
		? 1
		: Math.min(Math.max(quality, 0), 1);
}

// `*/*` is 1, `text/*` is 2, `text/html` is 3, and with parameters that the
// offered type has too, 4.
function mediaRangeFit(
	range: ParsedHeaderValue,
	offered: ParsedHeaderValue,
): number {
	const [type, subtype] = range.value.split("/") as [string, string?];
	const [offeredType, offeredSubtype] = offered.value.split("/") as [
		string,
		string?,
	];

	if (type === "*" && (subtype === "*" || subtype === undefined)) return 1;
	if (type !== offeredType) return 0;
	if (subtype === "*") return 2;
	if (subtype !== offeredSubtype) return 0;

	let withParameters = false;
	for (const [name, value] of range.parameters) {
		// What comes after `q` says how the response is wanted, not which.
		if (name === "q") break;
		if (offered.parameters.get(name)?.toLowerCase() !== value.toLowerCase()) {
			return 0;
		}
		withParameters = true;
	}

	return withParameters ? 4 : 3;
}

// `*` is 1. A range that is more exact than what is offered (`pt-BR` for
// `pt`) is 2, and no fit when it refuses: it refuses that variety alone.
// A range that is what is offered, or begins it, is 3 and its length, so
// that the longer one wins.
function languageRangeFit(
	range: ParsedHeaderValue,
	offered: ParsedHeaderValue,
): number {
	const wanted = range.value;
	const tag = offered.value;

	if (wanted === "*") return 1;
	if (wanted === tag || tag.startsWith(wanted + "-")) return 3 + wanted.length;
	if (wanted.startsWith(tag + "-")) return qualityOf(range) > 0 ? 2 : 0;
	return 0;
}
