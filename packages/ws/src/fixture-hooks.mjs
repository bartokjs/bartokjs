// For the fixture of the tests on Node: the core is taken as it is written,
// beside this package, and not as it was last built. The fixture starts
// servers with the core's source, and a response that is made here has to
// be one of the class that its adapters know.
import { registerHooks } from "node:module";

const index = new URL("../../bartok/src/index.ts", import.meta.url).href;

registerHooks({
	resolve(specifier, context, nextResolve) {
		return specifier === "@bartokjs/bartok"
			? { url: index, shortCircuit: true }
			: nextResolve(specifier, context);
	},
});
