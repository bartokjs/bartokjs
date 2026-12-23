/**
 * Creates the check of a body parser's `contentTypes`. The check returns
 * whether a request's `Content-Type` header is one of the accepted types.
 *
 * An accepted type is a lowercase media type without parameters
 * (`text/plain`), a type with any subtype (`text/*`), or `*` for any type.
 * `*` also accepts a request without a `Content-Type` header.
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
