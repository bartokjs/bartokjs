// Content negotiation: which of the forms that a server has of something a
// client would rather have, by its `Accept` and `Accept-Language` headers.
// RFC 9110, 12.5.

import { fail, type BuiltinErrors } from "./errors.ts";
import { parseHeaderList, type ParsedHeaderValue } from "./header-value.ts";
import type { BaseContext } from "./request.ts";
import { vary } from "./vary.ts";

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
	return choose(header, offered, mediaRangeFit);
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
	return choose(header, offered, languageRangeFit);
}

/**
 * What `negotiate` answers with: what one of the functions that were
 * offered returns, or the error `notAcceptable` when the client takes none
 * of them and nothing was offered for that case under `"*"`.
 */
export type NegotiatedResponse<Offered extends Record<string, () => unknown>> =
	| ReturnType<Offered[keyof Offered]>
	| (Offered extends { "*": unknown } ? never : BuiltinErrors["notAcceptable"]);

/**
 * Answers with the form of something that the client would rather have, by
 * the `Accept` header of the request: `accept()`, and the HTTP around it.
 *
 * ```ts
 * app.get("/notes/{id}", (ctx) => {
 * 	const note = find(ctx.params.id);
 * 	return negotiate(ctx, {
 * 		"text/html": () => html(page(note)),
 * 		"application/json": () => json(note),
 * 	});
 * });
 * ```
 *
 * - What is offered is a function for each media type, which makes the
 *   response. The one that `accept()` chooses is called, and no other.
 * - The response says `Vary: Accept`, whichever it is: the one under `"*"`
 *   and the error as well. See `vary()`.
 * - When the client takes none of the types, the function under `"*"` is
 *   called. Without one the answer is the error `notAcceptable` (406),
 *   whose details are the types that were `offered`, and which an error
 *   map can say the look of.
 *
 * A function may return a promise of its response. What is no response (a
 * rewrite, `NO_MATCH`) is returned as it is.
 *
 * @param ctx The context of the request.
 * @param offered What makes the response for each media type, and for `"*"`.
 */
export function negotiate<const Offered extends Record<string, () => unknown>>(
	ctx: BaseContext,
	offered: Offered,
): NegotiatedResponse<Offered> {
	return respond(ctx, offered, "Accept", mediaRangeFit) as never;
}

// The response for what the header chooses, with the header in its `Vary`.
function respond(
	ctx: BaseContext,
	offered: Record<string, () => unknown>,
	header: string,
	fit: Fit,
): unknown {
	const chosen = choose(ctx.request.headers.get(header), offered, fit);
	const answer =
		chosen === undefined
			? fail(ctx, "notAcceptable", 406, { offered: Object.keys(offered) })
			: chosen();

	if (typeof (answer as { then?: unknown } | null)?.then === "function") {
		return (answer as Promise<unknown>).then((awaited) =>
			varied(awaited, header),
		);
	}

	return varied(answer, header);
}

// What is no response goes on as it is.
function varied(answer: unknown, header: string): unknown {
	const headers = (answer as { headers?: { append?: unknown } } | undefined)
		?.headers;
	return typeof headers?.append === "function"
		? vary(answer as Parameters<typeof vary>[0], header)
		: answer;
}

// How well a range of the header fits what is offered: 0 for not at all,
// and more for a more exact fit.
type Fit = (range: ParsedHeaderValue, offered: ParsedHeaderValue) => number;

function choose<Offered extends Record<string, unknown>>(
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
