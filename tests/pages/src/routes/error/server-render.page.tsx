export function serverLoad() {
	return { loaded: "What the load of the page that throws gave" };
}

/**
 * Throws whenever it is rendered: on the server for a document, where the
 * page is rendered again with a boundary in its place.
 */
export default function ServerRenderErrorPage(): never {
	throw new Error("Thrown while rendering, for the tests");
}
