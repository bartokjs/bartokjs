// The fixture plugin's hooks for the browser.
import type { ClientHooks } from "../../plugin.ts";

/** The URLs of the pages that were on the screen. */
export const seen: string[] = [];

const hooks: ClientHooks = {
	onNavigation(url) {
		seen.push(url.href);
	},
};

export default hooks;
