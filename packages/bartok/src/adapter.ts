// What an adapter is written with, for one that is a package of its own:
// the adapters of this package take the same things from where they are.
// The rest of what an adapter needs is in the main entry: `Handler`,
// `BaseContext`, `BartokRequest`, `RequestHeaders`, `BartokResponse` with
// `peekHeaders()`, `BartokHeaders` with `flat`, and `FILE` for a body that
// is a file.

export {
	isValidHost,
	parseRequestTarget,
	parseRewriteTarget,
	stripAbsoluteForm,
} from "./request-target.ts";
export type { RequestTarget } from "./request-target.ts";

export { clientAddress } from "./request.ts";
export type { RequestOwner } from "./request.ts";

export { printError } from "./composer.ts";
