import { ServerCallError } from "@bartokjs/pages";

// What became of a call, as a line of text: what it gave, or what it was
// rejected with.
export function said(call: Promise<unknown>): Promise<string> {
	return call.then(
		(data) => `gave ${JSON.stringify(data)}`,
		(error: unknown) =>
			error instanceof ServerCallError
				? `rejected ${error.status} ${JSON.stringify(
						error.redirect ?? error.issues ?? error.data,
					)}`
				: `threw ${String(error)}`,
	);
}
