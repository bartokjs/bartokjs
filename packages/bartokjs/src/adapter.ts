// What an adapter is written with, for one that is a package of its own:
// the adapters of this package take the same things from where they are.
// The rest of what an adapter needs is in the main entry: `Handler`,
// `BaseContext`, `BartokRequest`, `RequestHeaders`, `BartokResponse` with
// `peekHeaders()`, `BartokHeaders` with `flat`, `FILE` for a body that
// is a file, and `UPGRADE` for one that takes the connection over.

export {
	isValidHost,
	parseRequestTarget,
	parseRewriteTarget,
	stripAbsoluteForm,
} from "./request-target.ts";
export type { RequestTarget } from "./request-target.ts";

export { clientAddress, HANDLER, handlerOf } from "./request.ts";
export type { RequestOwner, Servable } from "./request.ts";

export { printError } from "./composer.ts";

// For an adapter that takes `origin` and `proxy`, as those of this package do.
export { behindProxy, createForwarding } from "./forwarding.ts";
export type { Forwarding, ListenerForwardingOptions } from "./forwarding.ts";
