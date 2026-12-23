// Content negotiation: which of the forms that a server has of something a
// client would rather have, by its `Accept` and `Accept-Language` headers.
// RFC 9110, 12.5.

import { fail, type BuiltinErrors } from "./errors.ts";
import { parseHeaderList, type ParsedHeaderValue } from "./header-value.ts";
import type { BaseContext } from "./request.ts";
import { vary } from "./vary.ts";

/**
 * Result of a negotiation: one of the offered values, or `undefined` when
 * the client accepts none of them and nothing is offered under `"*"`.
 */
export type Negotiated<Offered extends Record<string, unknown>> =
	| Offered[keyof Offered]
	| (Offered extends { "*": unknown } ? never : undefined);

/**
 * Returns the offered value for the media type that the client prefers, by
 * the request's `Accept` header.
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
 * - An offered type gets the quality of the most specific range that it
 *   matches in the header: `text/html`, then `text/*`, then the range that
 *   matches every type. A range with `q=0` excludes the types that it
 *   matches.
 * - The type with the highest quality wins. Among equal qualities, the type
 *   that was offered first wins, so the order of the offers is the server's
 *   preference.
 * - Without the header, all types have the same quality, and the first one
 *   wins.
 * - `"*"` is not a media type. Its value is returned when the client
 *   accepts none of the types.
 *
 * A response that depends on the result must declare `vary: accept`.
 *
 * @param header Value of the `Accept` header.
 * @param offered Values by media type, and a value for `"*"`.
 */
export function accept<const Offered extends Record<string, unknown>>(
	header: string | null | undefined,
	offered: Offered,
): Negotiated<Offered> {
	return choose(header, offered, mediaRangeFit);
}

/**
 * Returns the offered value for the language that the client prefers, by
 * the request's `Accept-Language` header.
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
 * A language range matches the offered tags that equal it or start with it:
 * `en` matches `en-US`. An offered language also matches a range that is
 * more specific than its tag, when no better match is offered: `pt` for a
 * client that requests `pt-BR` alone. The comparison is case-insensitive.
 *
 * The other rules are those of `accept()`. The most specific range sets an
 * offered language's quality, and `q=0` excludes. The highest quality wins,
 * and the first offered language among equal qualities. The value under
 * `"*"` is returned when the client accepts none of the languages.
 *
 * A response that depends on the result must declare
 * `vary: accept-language`.
 *
 * @param header Value of the `Accept-Language` header.
 * @param offered Values by language, and a value for `"*"`.
 */
export function acceptLanguage<const Offered extends Record<string, unknown>>(
	header: string | null | undefined,
	offered: Offered,
): Negotiated<Offered> {
	return choose(header, offered, languageRangeFit);
}

/**
 * Result of `negotiate()`: the return value of one of the offered
 * functions, or the error `notAcceptable` when the client accepts none of
 * them and no function is offered under `"*"`.
 */
export type NegotiatedResponse<Offered extends Record<string, () => unknown>> =
	| ReturnType<Offered[keyof Offered]>
	| (Offered extends { "*": unknown } ? never : BuiltinErrors["notAcceptable"]);

/**
 * Responds with the representation that the client prefers, by the
 * request's `Accept` header. Chooses with `accept()`, and adds the HTTP
 * around it.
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
 * - The offers are a function for each media type, which creates the
 *   response. Only the function that `accept()` chooses is called.
 * - The response has `Vary: Accept`, whichever function created it,
 *   including the one under `"*"` and the error. See `vary()`.
 * - When the client accepts none of the types, the function under `"*"` is
 *   called. Without that function, the result is the error `notAcceptable`
 *   (406). Its details are the `offered` types, and an error map can define
 *   its response.
 *
 * A function can return a promise of its response. A value that is not a
 * response (a rewrite, `NO_MATCH`) is returned as it is.
 *
 * @param ctx The request context.
 * @param offered Functions that create the response, by media type, and a
 * function for `"*"`.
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
