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

/** The plugin's services for the browser. */
export const services = () => ({ stamp: "stamped in the browser", seen });
