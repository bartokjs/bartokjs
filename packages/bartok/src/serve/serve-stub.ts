// What `@bartokjs/bartok/serve` is where none of the conditions `bun`,
// `deno` and `node` holds, and where its types come from everywhere.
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
 * runs on: Node, Bun or Deno.
 *
 * ```ts
 * import { serve } from "@bartokjs/bartok/serve";
 *
 * const server = serve(app, { port: 3000 });
 * ```
 *
 * `serve` of `@bartokjs/bartok/node`, `/bun` and `/deno` is the same for one
 * runtime, with the options that only that one has.
 */
export const serve: ServeFn = () => {
	throw new Error(
		'@bartokjs/bartok/serve is for Node, Bun and Deno. On one of them, see that what loads or bundles the program uses the condition "node", "bun" or "deno".',
	);
};
