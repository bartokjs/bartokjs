// Bundles the service into `dist/service.js`, the one file that Fastly's
// compiler takes.
import { rolldown } from "rolldown";

const build = await rolldown({
	input: "src/service.ts",
	platform: "neutral",
	resolve: { mainFields: ["module", "main"], conditionNames: ["fastly"] },
});
await build.write({
	file: "dist/service.js",
	format: "esm",
	codeSplitting: false,
});
await build.close();
