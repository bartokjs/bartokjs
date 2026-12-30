// What the page's last example assumes: the parser of the page, with what
// it tells the typed client.
import { chain, takes, type SentBytes, type UnreadBody } from "bartokjs";

export function parseToFile(_options: { directory: string; maxSize: number }) {
	return chain<UnreadBody>()
		.use(takes<SentBytes, "text/csv">())
		.wrapDerive("body", () => ({ value: { path: "" } }));
}
