// An app without a server (`spa`): Vite's own `index.html` is the document
// of every page, in a build of the client alone and in Vite's development
// server, and what would need a server is refused.
import {
	mkdir,
	mkdtemp,
	readFile,
	realpath,
	rm,
	writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { AddressInfo } from "node:net";
import {
	build,
	createServer,
	resolveConfig,
	type InlineConfig,
	type Plugin,
} from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fsRoutes } from "./fs-routes.ts";
import { routes, type RoutesOptions } from "./routes.ts";

const FILES: Record<string, string> = {
	"package.json": `{ "type": "module" }`,
	"index.html": [
		`<!doctype html>`,
		`<html>`,
		`<head>`,
		`<meta charset="utf-8">`,
		`<title>The app</title>`,
		`</head>`,
		`<body>`,
		`<div id="root"></div>`,
		`<script type="module" src="/src/main.ts"></script>`,
		`</body>`,
		`</html>`,
	].join("\n"),
	"src/main.ts": `import { routes } from "./routes.client.gen.ts";\nconsole.log(routes.length);\n`,
	// What the browser's file imports, made small: the tests are of the
	// build and not of the pages in a browser.
	"src/runtime.ts": `export const matcher = (make: unknown) => make;\n`,
	"src/renderer.ts": `export const renderer = {};\n`,
	"src/routes/layout.tsx": [
		`export function clientBeforeLoad() { return {}; }`,
		`export default function Layout() {}`,
	].join("\n"),
	"src/routes/(home).page.tsx": `export default function Home() {}\n`,
	"src/routes/users/[id].page.tsx": [
		`export function clientLoad() { return { name: "Ada" }; }`,
		`export const head = { title: "A user" };`,
		`export default function User() {}`,
	].join("\n"),
};

let root: string;

const renderer = (): Plugin => ({
	name: "test-renderer",
	api: {
		bartokPages: {
			renderer: {
				name: "test",
				server: join(root, "src/renderer.ts"),
				browser: join(root, "src/renderer.ts"),
			},
		},
	},
});

const plugins = (
	options: RoutesOptions = {},
	mode?: Parameters<typeof fsRoutes>[0],
) => [
	renderer(),
	fsRoutes(mode),
	routes({ spa: true, clientRuntime: "./runtime.ts", ...options }),
];

const inline = (config: InlineConfig = {}): InlineConfig => ({
	root,
	configFile: false,
	logLevel: "silent",
	plugins: plugins(),
	...config,
});

beforeAll(async () => {
	root = await realpath(await mkdtemp(join(tmpdir(), "pages-spa-")));
	for (const [name, content] of Object.entries(FILES)) {
		await mkdir(dirname(join(root, name)), { recursive: true });
		await writeFile(join(root, name), content);
	}
});

afterAll(async () => {
	await rm(root, { recursive: true, force: true });
});

describe("an app without a server", () => {
	it("has Vite's own document and build, and nothing of a server", async () => {
		const config = await resolveConfig(inline(), "build");

		expect(config.appType).toBe("spa");
		expect(config.environments.client!.build.outDir).toBe("dist");
		expect(config.environments.client!.build.assetsDir).toBe("_app/assets");
		// Vite builds `index.html`, which names the entry.
		expect(
			config.environments.client!.build.rolldownOptions.input,
		).toBeUndefined();
		// Vite has no environment of a server for such an app.
		expect(Object.keys(config.environments)).toEqual(["client"]);
	});

	it("writes every page as the browser's, and the server's file for the types alone", async () => {
		await resolveConfig(inline(), "build");

		const client = await readFile(
			join(root, "src/routes.client.gen.ts"),
			"utf8",
		);
		expect(client.match(/\t\tdata: false,/g)).toHaveLength(2);

		const server = await readFile(join(root, "src/routes.gen.ts"), "utf8");
		expect(server).toContain(`export interface Levels {`);
		// No document is written, so nothing imports what one needs.
		expect(server).not.toContain("?assets");
		expect(server.match(/\t\t\tmode: "client",/g)).toHaveLength(2);
	});

	it("builds `index.html` with the mark of the end of the head, after the head that the app wrote", async () => {
		await build(inline());

		const html = await readFile(join(root, "dist/index.html"), "utf8");
		const head = html.slice(0, html.indexOf("</head>"));
		expect(head).toMatch(
			/<title>The app<\/title>[\s\S]*<meta name="bartok-pages-head-end" content="">/,
		);
		expect(html).toMatch(
			/<script type="module" crossorigin src="\/_app\/assets\//,
		);
		expect(html).toContain(`<div id="root"></div>`);
	});

	it("leaves a mark that the app wrote where it is", async () => {
		const written = FILES["index.html"]!.replace(
			"<meta charset",
			`<meta name="bartok-pages-head-end" content="">\n<meta charset`,
		);
		await writeFile(join(root, "index.html"), written);
		try {
			await build(inline());
			const html = await readFile(join(root, "dist/index.html"), "utf8");
			expect(html.match(/bartok-pages-head-end/g)).toHaveLength(1);
		} finally {
			await writeFile(join(root, "index.html"), FILES["index.html"]!);
		}
	});

	it("answers every path with `index.html` in the development server", async () => {
		const server = await createServer(
			inline({
				server: { port: 0, ws: false },
				optimizeDeps: { noDiscovery: true },
			}),
		);
		await server.listen();
		try {
			const { port } = server.httpServer!.address() as AddressInfo;
			for (const path of ["/", "/users/1", "/nowhere"]) {
				const response = await fetch(`http://localhost:${port}${path}`, {
					headers: { accept: "text/html" },
				});
				expect(response.status).toBe(200);
				const html = await response.text();
				expect(html).toContain(`<title>The app</title>`);
				expect(html).toContain(
					`<meta name="bartok-pages-head-end" content="">`,
				);
				expect(html).toContain(`<script type="module" src="/@vite/client">`);
			}
		} finally {
			await server.close();
		}
	});
});

describe("what an app without a server refuses", () => {
	const refused = (config: InlineConfig) =>
		expect(resolveConfig(inline(config), "build")).rejects;

	it("a page that is said to be rendered otherwise", async () => {
		await refused({ plugins: plugins({}, { mode: () => "hydrate" }) }).toThrow(
			/^src\/routes\/\S+: `spa` requires every page to be client-rendered/,
		);
		await refused({
			plugins: plugins({}, { mode: () => ({ mode: "client", data: true }) }),
		}).toThrow(/without data in its document/);
	});

	it("leaves out a page of no mode, and takes one that says the browser's", async () => {
		await resolveConfig(
			inline({
				plugins: plugins(
					{},
					{ mode: (route) => (route.pattern === "/" ? "none" : "client") },
				),
			}),
			"build",
		);
		const client = await readFile(
			join(root, "src/routes.client.gen.ts"),
			"utf8",
		);
		expect(client).not.toContain("(home).page.tsx");
		expect(client).toContain("users/[id].page.tsx");
	});

	it("an export of the server in a level", async () => {
		const file = join(root, "src/routes/users/[id].page.tsx");
		for (const [name, hint] of [
			["serverLoad", "Load the level's data in `clientLoad` instead"],
			["renderOptions", "Remove it: no page is rendered on a server"],
			["serverHooks", "Guard the pages with `clientBeforeLoad` instead"],
		] as const) {
			await writeFile(
				file,
				`export const ${name} = {};\nexport default function User() {}\n`,
			);
			try {
				await refused({}).toThrow(
					`src/routes/users/[id].page.tsx exports \`${name}\`, which \`spa\` does not support: a single-page app has no server. ${hint}`,
				);
			} finally {
				await writeFile(file, FILES["src/routes/users/[id].page.tsx"]!);
			}
		}
	});

	it("a function of the server anywhere in the source", async () => {
		const file = join(root, "src/api.ts");
		await writeFile(
			file,
			[
				`import { serverMutation } from "@bartokjs/pages";`,
				`export const save = serverMutation(async () => {});`,
			].join("\n"),
		);
		try {
			await refused({}).toThrow(
				"src/api.ts: `save` is a mutation, which `spa` does not support: a single-page app has no server",
			);
		} finally {
			await rm(file);
		}
	});

	it("what a plugin has for a server, while its hooks for the browser are generated", async () => {
		const plugin = (api: object): Plugin => ({
			name: "test-plugin",
			api: { bartokPages: api },
		});
		for (const kind of [
			"serverHooks",
			"serverRoutes",
			"serverRender",
			"serverServices",
		]) {
			await expect(
				resolveConfig(
					inline({
						plugins: [...plugins(), plugin({ [kind]: "@test/plugin/server" })],
					}),
					"build",
				),
			).rejects.toThrow(
				`test-plugin has \`${kind}\`, which \`spa\` does not support: a single-page app has no server`,
			);
		}

		await resolveConfig(
			inline({
				plugins: [
					...plugins(),
					plugin({ clientHooks: join(root, "src/plugin.ts") }),
				],
			}),
			"build",
		);
		const client = await readFile(
			join(root, "src/routes.client.gen.ts"),
			"utf8",
		);
		expect(client).toContain(`import hooks0 from "./plugin.ts";`);
		expect(client).toContain(`export const hooks = pluginHooks([hooks0]);`);
	});

	it("services of a server, while those of the browser are every function's", async () => {
		expect(() =>
			routes({ spa: true, serverServices: "src/services.server.ts" }),
		).toThrow(
			"`spa` does not support `serverServices`. A single-page app has no server: name the services' factory in `clientServices`",
		);

		await resolveConfig(
			inline({
				plugins: [
					...plugins({ clientServices: "src/services.ts" }),
					{
						name: "test-plugin",
						api: {
							bartokPages: { clientServices: join(root, "src/plugin.ts") },
						},
					},
				],
			}),
			"build",
		);
		const client = await readFile(
			join(root, "src/routes.client.gen.ts"),
			"utf8",
		);
		// The plugin's, and then the app's own.
		expect(client).toContain(
			[
				`import services0 from "./plugin.ts";`,
				`import services1 from "./services.ts";`,
			].join("\n"),
		);
		expect(client).toContain(
			`export const services = browserServices([services0, services1]);`,
		);

		const server = await readFile(join(root, "src/routes.gen.ts"), "utf8");
		expect(server).toContain(
			`export type ClientServices = MergedServices<[ReturnType<typeof clientServices0>, ReturnType<typeof clientServices1>]>;`,
		);
		expect(server).toContain(`export type Services = ClientServices;`);
		// The types alone: the server's file runs no factory of the browser.
		expect(server).not.toMatch(/^import (?!type).*services/m);

		// As it was, for the tests after this one.
		await resolveConfig(inline(), "build");
	});

	it("prerendering, and a browser entry other than what `index.html` names", () => {
		expect(() => routes({ spa: true, prerender: ["/"] })).toThrow(
			"`spa` does not support `prerender`",
		);
		expect(() => routes({ spa: true, clientEntry: "src/main.ts" })).toThrow(
			"`spa` does not support `clientEntry`",
		);
		expect(() =>
			routes({
				spa: true,
				addresses: "src/addresses.ts",
				localized: "src/localized.server.ts",
			}),
		).toThrow("`spa` does not support `localized`");
	});
});
