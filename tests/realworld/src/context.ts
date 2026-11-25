import type { BaseContext } from "@bartokjs/bartok";
import type { Conduit } from "./conduit.ts";

/** What the API needs from the app that uses it. */
export interface ConduitContext extends BaseContext {
	/** The store. */
	conduit: Conduit;
	/** The secret that tokens are signed with. */
	jwtSecret: string;
}
