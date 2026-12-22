// The script of `packages/bartokjs/docs/bundling.md`, with the options of
// its row for Fastly Compute.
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
