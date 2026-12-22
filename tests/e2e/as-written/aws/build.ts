// The script of `packages/bartokjs/docs/bundling.md`, once for each function:
// "Bundle the entry file into that folder as `index.mjs`, with
// `platform: "node"`". The site's files are copied beside the function that
// serves them, as "Files" of the page says.
import { cpSync } from "node:fs";
import { rolldown } from "rolldown";

for (const [input, folder] of [
	["src/lambda.ts", "dist/whole"],
	["src/lambda-streaming.ts", "dist/streaming"],
] as const) {
	const build = await rolldown({ input, platform: "node" });
	await build.write({
		file: `${folder}/index.mjs`,
		format: "esm",
		codeSplitting: false,
	});
	await build.close();
}

cpSync("public", "dist/whole/public", { recursive: true });
