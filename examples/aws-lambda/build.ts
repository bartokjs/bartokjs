// Bundles the function into `dist/index.mjs`, the one file that Lambda
// runs.
import { rolldown } from "rolldown";

const build = await rolldown({ input: "src/lambda.ts", platform: "node" });
await build.write({
	file: "dist/index.mjs",
	format: "esm",
	codeSplitting: false,
});
await build.close();
