// `bartokjs/server-base`: what the `serve()` of each runtime is made
// of, for a `serve()` on another server, as `@bartokjs/uwebsockets` has.
//
// An entry of its own, and not a part of `bartokjs/adapter`: it
// uses `node:process`, which an adapter has no need of.
export {
	AbstractServer,
	forwardingOf,
	hostnameOf,
	IN_SECOND,
	portOf,
	refuseOwned,
	removeStaleSocket,
	unixOf,
} from "./abstract-server.ts";
export type { AbstractServerOptions } from "./abstract-server.ts";

export type {
	ClosingReason,
	Servable,
	ServeFn,
	Server,
	ServerAddress,
	ServerOptions,
	TlsOptions,
} from "./serve-interface.ts";
