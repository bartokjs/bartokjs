// The search of the documentation, as the builder of its index and the
// browser both have it: the words of a text, and the sections that a query
// finds in an index. `search-index.ts` builds the index when the site is
// built, and `search.tsx` is the box in the header.

/**
 * The index of the search: the sections of the documentation, and for each
 * word the sections that have it.
 */
export interface SearchIndex {
	/**
	 * Each section, in the order of the pages: its address, the title of its
	 * page, and its own heading, which is empty for the part of a page
	 * before its first heading.
	 */
	sections: [url: string, title: string, heading: string][];
	/** Every word of the sections, in lower case and sorted. */
	words: string[];
	/**
	 * For each word, the sections that have it, in their order. A section is
	 * its number less the number of the one before it, alone when the word
	 * weighs 1 there and with its weight otherwise.
	 */
	postings: (number | [section: number, weight: number])[][];
}

export interface SearchResult {
	url: string;
	/** Title of the section's page. */
	title: string;
	/** The section's heading, or an empty string for the top of a page. */
	heading: string;
}

// Words that nearly every section has, which the index leaves out.
const COMMON = new Set(
	"a an and are as at be but by can for from has have if in into is it its not of on or so that the their then there these this to was when which with you your".split(
		" ",
	),
);

/**
 * Returns the words of a text as the index has them: in lower case, without
 * those of one letter and the most common ones.
 *
 * @param parts Whether a name in camel case or with underscores is also
 *   returned as its parts (`serverLoad` as `server` and `load` too), which
 *   is for the text that is indexed and not for a query.
 */
export function wordsOf(text: string, parts: boolean): string[] {
	const words: string[] = [];
	for (const word of text.match(/[\p{L}\p{N}_]+/gu) ?? []) {
		words.push(word.toLowerCase());
		if (!parts) continue;
		const pieces = word.split(/(?<=[a-z0-9])(?=[A-Z])|_/).filter(Boolean);
		if (pieces.length > 1) {
			for (const piece of pieces) words.push(piece.toLowerCase());
		}
	}

	return words.filter((word) => word.length > 1 && !COMMON.has(word));
}

/**
 * Returns the sections that have every word of a query, the best first.
 *
 * A word of the query finds the words that begin with it, so a query can be
 * a word that is still being typed. A word that nothing begins with finds
 * the words that are one edit away from it, for a typing mistake.
 */
export function search(
	index: SearchIndex,
	query: string,
	limit = 10,
): SearchResult[] {
	let found: Map<number, number> | undefined;
	for (const word of new Set(wordsOf(query, false))) {
		const scores = new Map<number, number>();
		for (const [at, factor] of matches(index.words, word)) {
			let section = 0;
			for (const entry of index.postings[at]!) {
				const [step, weight] = typeof entry === "number" ? [entry, 1] : entry;
				section += step;
				scores.set(section, (scores.get(section) ?? 0) + weight * factor);
			}
		}

		if (found) {
			// Every word has to be there, and a section's score is their sum.
			for (const [section, score] of found) {
				const more = scores.get(section);
				if (more === undefined) found.delete(section);
				else found.set(section, score + more);
			}
		} else {
			found = scores;
		}
	}

	// The best first, and at most three sections of one page.
	const results: SearchResult[] = [];
	const ofPage = new Map<string, number>();
	for (const [section] of [...(found ?? [])].sort(
		(a, b) => b[1] - a[1] || a[0] - b[0],
	)) {
		const [url, title, heading] = index.sections[section]!;
		const page = url.replace(/#.*/, "");
		const count = ofPage.get(page) ?? 0;
		if (count === 3) continue;
		ofPage.set(page, count + 1);
		results.push({ url, title, heading });
		if (results.length === limit) break;
	}

	return results;
}

// The words of the index that a word of a query finds, each by its place
// among the sorted words and with how much a match of it counts.
function matches(words: string[], word: string): [number, number][] {
	const found: [number, number][] = [];

	// The first word that is not before this one, by halving.
	let low = 0;
	let high = words.length;
	while (low < high) {
		const middle = (low + high) >> 1;
		if (words[middle]! < word) low = middle + 1;
		else high = middle;
	}

	// The word itself counts for most, and a longer one that begins with it
	// for less the longer it is.
	for (let at = low; words[at]?.startsWith(word); at++) {
		const length = words[at]!.length;
		found.push([at, length === word.length ? 3 : word.length / length]);
	}

	// A plural finds its singular: "hooks" finds "hook".
	const singular = /^(.{3,}?)(?:es|s)$/.exec(word)?.[1];
	if (singular !== undefined) {
		const at = words.indexOf(singular);
		if (at !== -1) found.push([at, 2]);
	}

	if (found.length || word.length < 3) return found;

	// Nothing begins with it: the words that are one edit away.
	for (const [at, candidate] of words.entries()) {
		if (oneEditApart(word, candidate)) found.push([at, 0.5]);
	}

	return found;
}

// Whether one letter was left out, added, mistaken or swapped with the one
// after it.
function oneEditApart(a: string, b: string): boolean {
	if (Math.abs(a.length - b.length) > 1) return false;
	const [short, long] = a.length <= b.length ? [a, b] : [b, a];

	let at = 0;
	while (at < short.length && short[at] === long[at]) at++;

	if (short.length === long.length) {
		return (
			short.slice(at + 1) === long.slice(at + 1) ||
			(short[at] === long[at + 1] &&
				short[at + 1] === long[at] &&
				short.slice(at + 2) === long.slice(at + 2))
		);
	}

	return short.slice(at) === long.slice(at + 1);
}
