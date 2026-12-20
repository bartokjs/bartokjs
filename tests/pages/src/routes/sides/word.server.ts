import { serverQuery } from "@bartokjs/pages";

// A file that is the server's alone, as its name says: the browser has
// the names that it exports and nothing of it. The tests look for this
// word in what the browser is sent.
export const WORD = "kept-by-the-server-alone";

export function wordLength(): number {
	return WORD.length;
}

// But for a query, which is the browser's to call wherever it is written.
export const askLength = serverQuery(() => WORD.length);
