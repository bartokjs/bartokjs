import {
	mkdir,
	mkdtemp,
	readFile,
	realpath,
	rm,
	writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build, type InlineConfig } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { headersFile } from "./headers-file.ts";

let root: string;

beforeAll(async () => {
	root = await realpath(await mkdtemp(join(tmpdir(), "pages-headers-")));
	await mkdir(join(root, "src"));
	await mkdir(join(root, "public"));
	await mkdir(join(root, "own"));
	await writeFile(join(root, "src/entry.client.ts"), `console.log("hello");\n`);
	await writeFile(join(root, "public/robots.txt"), "User-agent: *\n");
	await writeFile(join(root, "own/robots.txt"), "User-agent: *\n");
	await writeFile(
		join(root, "own/_headers"),
		"/robots.txt\n  X-Robots-Tag: noindex\n\n",
	);
});

afterAll(async () => {
	await rm(root, { recursive: true, force: true });
});

async function written(config: InlineConfig = {}): Promise<string> {
	await build({
		root,
		configFile: false,
		logLevel: "silent",
		plugins: [headersFile()],
		...config,
		build: {
			outDir: "dist/client",
			rolldownOptions: { input: "src/entry.client.ts" },
			...config.build,
		},
	});
	return readFile(join(root, "dist/client/_headers"), "utf8");
}

describe("the `_headers` file of the client's build", () => {
	it("says that what Vite built never changes, in the folder that the config names", async () => {
		expect(await written({ build: { assetsDir: "_app/assets" } })).toBe(
			"/_app/assets/*\n  Cache-Control: public, max-age=31536000, immutable\n",
		);
		expect(await written()).toBe(
			"/assets/*\n  Cache-Control: public, max-age=31536000, immutable\n",
		);
	});

	it("has the base of the app before the folder", async () => {
		expect(
			await written({ base: "/shop/", build: { assetsDir: "_app/assets" } }),
		).toContain("/shop/_app/assets/*\n");
	});

	it("keeps what the app's own file says, before it", async () => {
		expect(await written({ publicDir: "own" })).toBe(
			"/robots.txt\n  X-Robots-Tag: noindex\n\n" +
				"/assets/*\n  Cache-Control: public, max-age=31536000, immutable\n",
		);
		// The other files of the folder are there as ever.
		expect(await readFile(join(root, "dist/client/robots.txt"), "utf8")).toBe(
			"User-agent: *\n",
		);
	});
});
