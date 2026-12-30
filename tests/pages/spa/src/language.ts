/**
 * The language that the visitor chose, for the app as it is built with
 * `ADDRESSES=1`: the `lang` cookie, which a language switcher would set. The
 * browser's finder asks it before the browser's own languages, at a path
 * without a language.
 */
export function chosen(): string | undefined {
	return /(?:^|; )lang=([^;]*)/.exec(document.cookie)?.[1];
}
