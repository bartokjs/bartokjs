// A file that is the browser's alone, as its name says: the server has the
// names that it exports and nothing of it. The tests look for this word in
// what the server is built of.
export const MARK = "kept-by-the-browser-alone";

export function width(): number {
	return window.innerWidth;
}
