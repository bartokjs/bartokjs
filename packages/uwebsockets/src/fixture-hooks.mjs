// For the fixture of the tests: the core is taken as it is written, beside
// this package, and not as it was last built. The fixture serves the app
// that the core tests its own adapters with, which is made of the core's
// source, and a response of it has to be one of the same class that the
// adapter knows.
import { registerHooks } from "node:module";

const core = new URL("../../bartokjs/src/", import.meta.url);
const sources = new Map([
	["bartokjs", new URL("index.ts", core).href],
	["bartokjs/adapter", new URL("adapter.ts", core).href],
	["bartokjs/server-base", new URL("serve/server-base.ts", core).href],
]);

registerHooks({
	resolve(specifier, context, nextResolve) {
		const url = sources.get(specifier);
		return url ? { url, shortCircuit: true } : nextResolve(specifier, context);
	},
});
