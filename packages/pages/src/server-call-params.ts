// The path parameters of a call, on the server. The browser sends them
// beside the call, and the router never sees them: so what no path could
// have is refused here (an empty segment, a segment that stands for a
// folder, a rest that is no path). The router may still have taken a path
// apart in another way, where a segment has two parameters: a hook or a
// function checks a parameter of a call against its data, as one of a page.
import { parseRequestTarget } from "bartokjs/adapter";
import { CALL_PARAMS, paramsIn } from "./call.ts";
import { withoutTrailingSlash } from "./payload.ts";

/**
 * Returns the parameters that a call sent, for the path pattern that the
 * function is under: exactly those of the pattern, and none that it does not
 * have. Returns `undefined` when one is missing, or is not a value that the
 * parameter could have in a page's path.
 *
 * The pattern is the one of the build that responds. A tab of an earlier
 * build sends the parameters that the function's folder had then.
 */
export function paramsOfCall(
	prefix: string,
	queryString: string,
): Record<string, string> | undefined {
	const names = paramsIn(prefix);
	if (names.length === 0) return {};

	let sent: unknown;
	try {
		sent = JSON.parse(new URLSearchParams(queryString).get(CALL_PARAMS) ?? "");
	} catch {
		return;
	}

	if (typeof sent !== "object" || sent === null) return;

	const params: Record<string, string> = {};
	for (const { name, rest } of names) {
		const given: unknown = Object.hasOwn(sent, name)
			? (sent as Record<string, unknown>)[name]
			: undefined;
		if (typeof given !== "string") return;

		const value = rest ? restOf(given) : segmentOf(given);
		if (value === undefined) return;
		// Not by assigning: `__proto__` is a name too.
		Object.defineProperty(params, name, {
			value,
			enumerable: true,
			configurable: true,
			writable: true,
		});
	}

	return params;
}

// A parameter is decoded, and is a part of a segment or all of it. A path
// never has an empty one, or one that stands for a folder.
function segmentOf(value: string): string | undefined {
	if (value === "" || value === "." || value === "..") return;
	try {
		encodeURIComponent(value);
		return value;
	} catch {
		// Half of a surrogate pair, which is in no path.
		return;
	}
}

const DOT_SEGMENT = /\/(?:\.|%2e){1,2}(?:\/|$)/i;

// The rest of a path is as the path has it, with its first slash. The slash
// at its end is taken off, as for a page.
function restOf(value: string): string | undefined {
	if (value === "") return value;
	if (DOT_SEGMENT.test(value)) return;

	const target = parseRequestTarget(value);
	if (!target || target.queryString !== "") return;
	return withoutTrailingSlash(target.path);
}
