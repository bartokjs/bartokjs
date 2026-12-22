/**
 * Makes the check of a body parser's `contentTypes`: whether a request's
 * `Content-Type` header is one of the types that the parser accepts.
 *
 * A type in the list is a media type without parameters and in lower case
 * (`text/plain`), every subtype of a type (`text/*`), or `*` for anything
 * at all, which also takes a request that does not say what it sends.
 */
export function contentTypeCheck(
	accepted: readonly string[],
): (header: string | null) => boolean {
	if (accepted.includes("*") || accepted.includes("*/*")) return () => true;

	// `text/*` as `text/`, which a type then has to start with.
	const prefixes = accepted
		.filter((type) => type.endsWith("/*"))
		.map((type) => type.slice(0, -1));

	return (header) => {
		const essence = /^\s*([^;\s]+)/.exec(header ?? "")?.[1]?.toLowerCase();
		if (essence === undefined) return false;
		if (accepted.includes(essence)) return true;

		for (const prefix of prefixes) {
			if (essence.startsWith(prefix)) return true;
		}

		return false;
	};
}
