// `bartokjs/serve` when it is resolved without the export condition `bun`,
// `deno` or `node`: a `serve()` that throws. The entry's types are built
// from this file for every runtime.
import type { ServeFn } from "./serve-interface.ts";

export type {
	ClosingReason,
	Servable,
	ServeFn,
	Server,
	ServerAddress,
	ServerOptions,
	TlsOptions,
} from "./serve-interface.ts";

/**
 * Starts a server for an app or a handler, on the runtime that the program
 * runs on: Node, Bun, or Deno.
 *
 * ```ts
 * import { serve } from "bartokjs/serve";
 *
 * const server = serve(app, { port: 3000 });
 * ```
 *
 * `bartokjs/node`, `bartokjs/bun`, and `bartokjs/deno` each export a
 * `serve()` for a single runtime, which also takes that runtime's own
 * options.
 */
export const serve: ServeFn = () => {
	throw new Error(
		'bartokjs/serve only supports Node, Bun, and Deno. If this is one of them, the module was resolved without the "node", "bun", or "deno" export condition: add the runtime\'s condition to the bundler\'s or the loader\'s configuration.',
	);
};
