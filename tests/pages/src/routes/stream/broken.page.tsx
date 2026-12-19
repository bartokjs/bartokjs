import { BrokenParts } from "../../slow.tsx";

/**
 * A page of which a part throws on the server. With React the page is sent
 * with the fallback in that place, and the browser renders the part. With
 * Preact, which sends a page whole, the page failed.
 */
export default function BrokenPage() {
	return <BrokenParts />;
}
