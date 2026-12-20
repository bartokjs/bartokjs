// Makes one module of a program and what it imports, for a platform that
// takes one: a worker, a service of Fastly Compute, a function.
import { fileURLToPath } from "node:url";
import { rolldown, type InputOptions } from "rolldown";

export async function bundle(
	input: string,
	{
		conditions,
		...options
	}: Pick<InputOptions, "external" | "platform"> & {
		/**
		 * The conditions of the platform (`workerd`, `deno`, `fastly`), by
		 * which a package gives it the files that are for it: Bartok's
		 * entries with a part for one runtime are chosen so, and by nothing
		 * at run time.
		 */
		conditions?: string[];
	} = {},
): Promise<string> {
	const build = await rolldown({
		input,
		platform: "neutral",
		logLevel: "silent",
		// Not this package's tsconfig.json, which a bundler reads by itself:
		// its `paths` lead to the core's source, and what names the package
		// is to get the package as it was built.
		tsconfig: fileURLToPath(new URL("../tsconfig.run.json", import.meta.url)),
		// For a package that says where it starts in these fields alone, as
		// the one that Bartok writes cookies with does: without a platform
		// a bundler looks at neither, and leaves the import as it is.
		resolve: {
			mainFields: ["module", "main"],
			...(conditions && { conditionNames: conditions }),
		},
		...options,
	});
	const { output } = await build.generate({
		format: "esm",
		codeSplitting: false,
	});
	await build.close();

	return output[0].code;
}
