import {
	mkdir,
	mkdtemp,
	readdir,
	readFile,
	realpath,
	rm,
	writeFile,
} from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createBuilder, createLogger } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prerender, type PrerenderOptions } from "./prerender.ts";
import type { PagesApi, ResolvedRoute } from "./routes.ts";

// A server that is no app with pages: what the plugin asks of one is its
// answers. Built, it listens where `PORT` says, as `serve()` does, and
// leaves its port in a file for the test to ask it again afterwards.
const FILES: Record<string, string> = {
	"src/entry.client.ts": `console.log("the browser's");\n`,
	"src/server.ts": `
		import { writeFileSync } from "node:fs";
		import { createServer } from "node:http";

		const html = (text: string) => "<!doctype html><title>" + text + "</title>";

		createServer((request, response) => {
			const path = request.url!;
			const type = request.headers.accept;
			if (path === "/404" || path === "/pt/404" || path === "/lost") {
				response
					.writeHead(path === "/lost" ? 200 : 404, { "content-type": "text/html" })
					.end(html("not found at " + path));
			} else if (path.startsWith("/shell/")) {
				// As a catch-all page that the browser renders: one document
				// for every path.
				response.writeHead(200, { "content-type": "text/html" }).end(html("shell"));
			} else if (path.startsWith("/_app/data/app/")) {
				// Pages with nothing of the server's: no data.
				response.writeHead(404).end();
			} else if (path === "/app/gone/_") {
				response.writeHead(404).end();
			} else if (path.startsWith("/app/") || path.startsWith("/served/")) {
				// As pages with parameters that the browser renders.
				response
					.writeHead(200, { "content-type": "text/html" })
					.end(html("shell at " + path));
			} else if (path === "/moved") {
				response.writeHead(302, { location: "/pricing" }).end();
			} else if (path === "/text") {
				response.writeHead(200, { "content-type": "text/plain" }).end("text");
			} else if (path === "/_app/data/broken/data.json") {
				response.writeHead(500).end();
			} else if (path.startsWith("/_app/data/") && path !== "/_app/data/nodata/data.json") {
				response
					.writeHead(200, { "content-type": "application/json" })
					.end(JSON.stringify({ data: path, asked: type }));
			} else if (["/", "/pricing", "/docs/", "/nodata", "/broken", "/caf%C3%A9"].includes(path)) {
				response
					.writeHead(200, { "content-type": "text/html; charset=utf-8" })
					.end(html(path + " " + type + " " + process.env.BARTOK_PAGES_PRERENDER));
			} else {
				response.writeHead(404).end();
			}
		}).listen(Number(process.env.PORT), () => {
			writeFileSync("port.txt", process.env.PORT!);
		});
	`,
	// So that the server's build is `server.js`.
	"package.json": `{ "type": "module" }\n`,
	"exits.mjs": `console.log("no server here"); process.exit(3);\n`,
};

let root: string;

beforeAll(async () => {
	root = await realpath(await mkdtemp(join(tmpdir(), "pages-prerender-")));
	for (const [file, text] of Object.entries(FILES)) {
		await mkdir(dirname(join(root, file)), { recursive: true });
		await writeFile(join(root, file), text);
	}
});

afterAll(async () => {
	await rm(root, { recursive: true, force: true });
});

// What the builds warned of.
const warnings: string[] = [];

async function build(
	options: PrerenderOptions,
	// The app's pages, as `routes()` tells every plugin.
	pages?: readonly ResolvedRoute[],
): Promise<void> {
	const plugin = prerender(options);
	if (pages) {
		await (plugin.api as { bartokPages: PagesApi }).bartokPages.routesResolved!(
			pages as ResolvedRoute[],
		);
	}
	const builder = await createBuilder({
		root,
		configFile: false,
		logLevel: "silent",
		customLogger: {
			...createLogger("silent"),
			warn: (message) => void warnings.push(message),
		},
		plugins: [plugin],
		environments: {
			client: {
				build: {
					outDir: "dist/client",
					rolldownOptions: { input: "src/entry.client.ts" },
				},
			},
			ssr: {
				build: {
					outDir: "dist/server",
					rolldownOptions: { input: "src/server.ts" },
				},
			},
		},
	});
	await builder.buildApp();
}

const written = (file: string) =>
	readFile(join(root, "dist/client", file), "utf8");

const freePort = () =>
	new Promise<number>((resolve) => {
		const server = createServer().listen(0, () => {
			const { port } = server.address() as AddressInfo;
			server.close(() => resolve(port));
		});
	});

describe("pages written as files when the app is built", () => {
	it("starts the server's build with node, asks it for each page and its data, and stops it", async () => {
		await build({ paths: ["/", "/pricing", "/docs/"] });

		// A page is where a host of files has its path, and is asked for as
		// a document, by a server that is told what it is started for.
		expect(await written("index.html")).toBe(
			"<!doctype html><title>/ text/html 1</title>",
		);
		expect(await written("pricing.html")).toContain("/pricing text/html 1");
		expect(await written("docs/index.html")).toContain("/docs/ text/html 1");

		// Its data is where the browser asks for it.
		expect(JSON.parse(await written("_app/data/data.json"))).toEqual({
			data: "/_app/data/data.json",
			asked: "application/json",
		});
		expect(JSON.parse(await written("_app/data/pricing/data.json"))).toEqual({
			data: "/_app/data/pricing/data.json",
			asked: "application/json",
		});
		expect(JSON.parse(await written("_app/data/docs/data.json"))).toEqual({
			data: "/_app/data/docs/data.json",
			asked: "application/json",
		});

		// The client's own files are still there, and the server is not.
		expect(await readdir(join(root, "dist/client/assets"))).toHaveLength(1);
		const port = await readFile(join(root, "port.txt"), "utf8");
		await expect(fetch(`http://localhost:${port}/`)).rejects.toThrow();
	});

	it("writes a page that has no data on the server without any", async () => {
		await build({ paths: ["/nodata"] });

		expect(await written("nodata.html")).toContain("/nodata text/html");
		await expect(written("_app/data/nodata/data.json")).rejects.toThrow();
	});

	it("writes a path with letters that an address encodes under the file's own name", async () => {
		await build({ paths: ["/caf%C3%A9"] });

		expect(await written("café.html")).toContain("/caf%C3%A9 text/html");
	});

	it("tells a command its port from the address that it is given", async () => {
		const port = await freePort();
		await build({
			paths: ["/pricing"],
			command: "node dist/server/server.js",
			url: `http://localhost:${port}`,
		});

		expect(await written("pricing.html")).toContain("/pricing");
		expect(await readFile(join(root, "port.txt"), "utf8")).toBe(String(port));
	});

	describe("with a server that is running already", () => {
		let server: Server;
		let asked: string[];

		beforeAll(async () => {
			server = createServer((request, response) => {
				asked.push(request.url!);
				response
					.writeHead(200, {
						"content-type": request.url!.endsWith(".json")
							? "application/json"
							: "text/html",
					})
					.end(`"another server's ${request.url}"`);
			});
			await new Promise<void>((resolve) => server.listen(0, resolve));
		});

		afterAll(() => {
			server.close();
		});

		it("starts nothing and asks that one", async () => {
			asked = [];
			const { port } = server.address() as AddressInfo;
			await build({
				paths: ["/pricing"],
				command: false,
				url: `http://localhost:${port}`,
			});

			expect(await written("pricing.html")).toBe(`"another server's /pricing"`);
			expect(asked).toContain("/_app/data/pricing/data.json");
			// It is not the plugin's to stop.
			expect(server.listening).toBe(true);
		});

		// `localhost` is two addresses, and a server may listen at one
		// alone: Vite's does. Where `fetch()` asks the other, the plugin
		// asks both.
		for (const host of ["127.0.0.1", "::1"]) {
			it(`finds a server that listens at ${host} alone`, async (context) => {
				const one = createServer((request, response) => {
					response
						.writeHead(request.url!.endsWith(".json") ? 404 : 200, {
							"content-type": "text/html",
						})
						.end(`"at ${host}"`);
				});
				const listening = await new Promise<boolean>((resolve) => {
					one.once("error", () => resolve(false));
					one.listen(0, host, () => resolve(true));
				});
				// A machine without IPv6.
				if (!listening) return context.skip();

				try {
					const { port } = one.address() as AddressInfo;
					await build({
						paths: ["/pricing"],
						command: false,
						url: `http://localhost:${port}`,
					});
					expect(await written("pricing.html")).toBe(`"at ${host}"`);
				} finally {
					one.close();
				}
			});
		}
	});

	it("writes 404.html from a page that says 404, or from the path that it is told", async () => {
		await build({ paths: ["/pricing"], notFound: true });
		expect(await written("404.html")).toContain("not found at /404");
		expect(await written("pricing.html")).toContain("/pricing");
		// The not-found page has no data of its own to write.
		await expect(written("_app/data/404/data.json")).rejects.toThrow();

		// A page that the browser renders says 200, and no other page is needed.
		await build({ paths: [], notFound: "/lost" });
		expect(await written("404.html")).toContain("not found at /lost");

		// Anything that is no document fails the build, as for a page.
		const failed = build({ paths: [], notFound: "/gone" });
		await expect(failed).rejects.toThrow(
			"/gone (the not-found page): the content type is nothing",
		);
		await expect(build({ paths: [], notFound: "/moved" })).rejects.toThrow(
			"/moved (the not-found page): status 302, to /pricing",
		);
		expect(() => prerender({ paths: [], notFound: "404" })).toThrow(
			'"404" is not a valid page path',
		);
	});

	it("writes a 404.html for each path of a list, in the path's folder", async () => {
		warnings.length = 0;
		await build({
			paths: ["/pricing"],
			notFound: ["/404", "/pt/404", "/shell/lost"],
		});
		expect(await written("404.html")).toContain("not found at /404");
		expect(await written("pt/404.html")).toContain("not found at /pt/404");
		// One that the browser renders, whatever the path's last part is.
		expect(await written("shell/404.html")).toContain("shell");
		expect(await written("pricing.html")).toContain("/pricing");
		await expect(written("shell/lost.html")).rejects.toThrow();
		await expect(written("_app/data/pt/404/data.json")).rejects.toThrow();
		expect(warnings).toEqual([]);

		// One path is the site's 404.html, wherever the path is.
		await build({ paths: [], notFound: "/pt/404" });
		expect(await written("404.html")).toContain("not found at /pt/404");
		await expect(written("pt/404.html")).rejects.toThrow();

		// Each of them has to be a document.
		await expect(
			build({ paths: [], notFound: ["/404", "/gone/404"] }),
		).rejects.toThrow(
			"/gone/404 (the not-found page): the content type is nothing",
		);

		// A path of `paths` is compared with each of them.
		warnings.length = 0;
		await build({
			paths: ["/shell/typo"],
			notFound: ["/404", "/shell/404"],
		});
		expect(warnings).toEqual([
			expect.stringContaining(
				"/shell/typo has the same document as the not-found page (/shell/404)",
			),
		]);

		expect(() =>
			prerender({ paths: [], notFound: ["/404", "/pt/404", "/pt/lost"] }),
		).toThrow(
			"`notFound` has two paths in one folder, /pt/404 and /pt/lost. Both would be written as pt/404.html. Remove one of them",
		);
		expect(() => prerender({ paths: [], notFound: ["/404", "pt"] })).toThrow(
			'"pt" is not a valid page path',
		);
		// An empty list writes none, as `false`.
		await build({ paths: ["/pricing"], notFound: [] });
		await expect(written("404.html")).rejects.toThrow();
	});

	it("writes _redirects with a rewrite to its shell for each page of the browser that has a parameter", async () => {
		const page = (pattern: string, more: Partial<ResolvedRoute> = {}) =>
			({
				pattern,
				page: "src/routes/a.page.tsx",
				mode: "client",
				...more,
			}) as ResolvedRoute;
		const pages = [
			page("/app/{org}/{id}"),
			page("/app/links/{slug}"),
			// A name that is no placeholder's, and text that an address encodes.
			page("/app/ürün/{şehir}"),
			// None for these: no parameter, one that is a part of a segment,
			// the rest of the path, a page that the server renders, a shell
			// with the page's data in it, and a page with data on the server.
			page("/app/links/new"),
			page("/app/v{n}"),
			page("/app/docs{+rest}"),
			page("{+rest}"),
			page("/app/posts/{slug}", { mode: "hydrate" }),
			page("/app/inbox/{id}", { data: true }),
			page("/served/{id}"),
		];

		await build({ paths: ["/pricing"], redirectsFile: true }, pages);

		// The more specific pattern first, as the app finds a page, and each
		// with a slash at its end too.
		expect(await written("_redirects")).toBe(
			[
				"/app/links/:slug /_app/shells/app/links/slug 200",
				"/app/links/:slug/ /_app/shells/app/links/slug 200",
				"/app/%C3%BCr%C3%BCn/:p2 /_app/shells/2 200",
				"/app/%C3%BCr%C3%BCn/:p2/ /_app/shells/2 200",
				"/app/:org/:id /_app/shells/app/org/id 200",
				"/app/:org/:id/ /_app/shells/app/org/id 200",
				"",
			].join("\n"),
		);
		expect(await written("_app/shells/app/links/slug.html")).toContain(
			"shell at /app/links/_",
		);
		expect(await written("_app/shells/app/org/id.html")).toContain(
			"shell at /app/_/_",
		);
		expect(await written("_app/shells/2.html")).toContain(
			"shell at /app/%C3%BCr%C3%BCn/_",
		);
		expect(await readdir(join(root, "dist/client/_app/shells"))).toEqual([
			"2.html",
			"app",
		]);
		expect(await written("pricing.html")).toContain("/pricing");

		// The app's own file is kept, and the rewrites come after it.
		await mkdir(join(root, "public"), { recursive: true });
		await writeFile(join(root, "public/_redirects"), "/old /pricing 301\n");
		try {
			warnings.length = 0;
			await build({ paths: [], redirectsFile: true }, pages.slice(1, 2));
			expect(await written("_redirects")).toBe(
				"/old /pricing 301\n\n/app/links/:slug /_app/shells/app/links/slug 200\n/app/links/:slug/ /_app/shells/app/links/slug 200\n",
			);
			expect(warnings).toEqual([]);
			// With no page to write one for, the file is the app's.
			await build({ paths: ["/pricing"], redirectsFile: true }, pages.slice(3));
			expect(await written("_redirects")).toBe("/old /pricing 301\n");
		} finally {
			await rm(join(root, "public"), { recursive: true, force: true });
		}

		// A line of the app's own that matches every path of such a page is
		// warned of: the host takes it and never reaches the rewrite.
		await mkdir(join(root, "public"), { recursive: true });
		await writeFile(
			join(root, "public/_redirects"),
			[
				"# The app's own lines.",
				"/app/links/* /app/links 200",
				"/app/:a/:b/ /app 200",
				// These match some paths of a page, or none.
				"/app/links/first /first 301",
				"/app/links /pricing 301",
				"/app/links/:slug/more /pricing 301",
				"/other/* /pricing 301",
				"",
			].join("\n"),
		);
		try {
			warnings.length = 0;
			await build({ paths: [], redirectsFile: true }, pages.slice(0, 2));
			expect(warnings).toEqual([
				expect.stringContaining(
					'warning: prerender: the line "/app/links/* /app/links 200" in the app\'s _redirects file matches every path of the page /app/links/{slug}',
				),
				expect.stringContaining(
					'the line "/app/:a/:b/ /app 200" in the app\'s _redirects file matches every path of the page /app/links/{slug}',
				),
				expect.stringContaining(
					'the line "/app/:a/:b/ /app 200" in the app\'s _redirects file matches every path of the page /app/{org}/{id}',
				),
			]);
		} finally {
			await rm(join(root, "public"), { recursive: true, force: true });
		}

		// None without the option, and none without pages.
		await build({ paths: ["/pricing"] }, pages);
		await expect(written("_redirects")).rejects.toThrow();
		await build({ paths: ["/pricing"], redirectsFile: true });
		await expect(written("_redirects")).rejects.toThrow();

		// A shell that the server does not answer with fails the build.
		await expect(
			build({ paths: [], redirectsFile: true }, [page("/app/gone/{id}")]),
		).rejects.toThrow("/app/gone/_ (the shell of /app/gone/{id}): status 404");
	});

	it("warns of a path that has the not-found page's own document, which a catch-all page of the browser answers with", async () => {
		warnings.length = 0;
		await build({
			paths: ["/pricing", "/shell/typo", "/shell/404"],
			notFound: "/shell/404",
		});

		// Written all the same.
		expect(await written("shell/typo.html")).toContain("shell");
		expect(await written("404.html")).toContain("shell");
		expect(warnings).toEqual([
			"warning: prerender: /shell/typo has the same document as the not-found page (/shell/404). A client-rendered catch-all page responds with that document at every path that no other page has, so the path may not be a page's. Check the path, or remove it from `paths`",
		]);

		// Nothing to compare with when no not-found page is written.
		warnings.length = 0;
		await build({ paths: ["/shell/typo", "/shell/other"] });
		expect(warnings).toEqual([]);
	});

	it("asks a function for the paths, with the app's pages", async () => {
		const page = (pattern: string) =>
			({ pattern, page: `src/routes${pattern}.page.tsx` }) as ResolvedRoute;
		const given: string[][] = [];

		await build(
			{
				paths: async (routes) => {
					given.push(routes.map((route) => route.pattern));
					await Promise.resolve();
					return routes
						.map((route) => route.pattern)
						.filter((pattern) => !pattern.includes("{"))
						.concat("/docs/");
				},
			},
			[page("/pricing"), page("/links/{slug}"), page("/{+rest}")],
		);

		expect(given).toEqual([["/pricing", "/links/{slug}", "/{+rest}"]]);
		expect(await written("pricing.html")).toContain("/pricing text/html");
		expect(await written("docs/index.html")).toContain("/docs/ text/html");

		// Without `routes()` there are no pages to give.
		await build({ paths: (routes) => routes.map((route) => route.pattern) });

		// What it returns is checked as a list is.
		await expect(build({ paths: () => ["pricing"] })).rejects.toThrow(
			'"pricing" is not a valid page path',
		);
		await expect(
			build({ paths: (() => "/pricing") as unknown as () => string[] }),
		).rejects.toThrow("prerender: `paths` must return an array of page paths");
	});

	it("fails the build for a page that is not answered with a document, says which, and writes none", async () => {
		const failed = build({
			paths: ["/pricing", "/moved", "/gone", "/text", "/broken"],
		});

		await expect(failed).rejects.toThrow("/moved: status 302, to /pricing\n");
		await expect(failed).rejects.toThrow("/gone: status 404\n");
		await expect(failed).rejects.toThrow(
			"/text: the content type is text/plain\n",
		);
		await expect(failed).rejects.toThrow(
			"/_app/data/broken/data.json (the data of /broken): status 500",
		);
		await expect(written("pricing.html")).rejects.toThrow();

		// And the server is stopped all the same.
		const port = await readFile(join(root, "port.txt"), "utf8");
		await expect(fetch(`http://localhost:${port}/`)).rejects.toThrow();
	});

	it("fails a build of the client alone before it builds anything, and says how to build both", async () => {
		await mkdir(join(root, "dist/client"), { recursive: true });
		await writeFile(join(root, "dist/client/kept.txt"), "of the last build");

		// As `vite build` without `--app` makes its builder.
		const alone = async (options: PrerenderOptions) => {
			const builder = await createBuilder(
				{
					root,
					configFile: false,
					logLevel: "silent",
					plugins: [prerender(options)],
					build: {
						outDir: "dist/client",
						rolldownOptions: { input: "src/entry.client.ts" },
					},
				},
				null,
			);
			await builder.buildApp();
		};

		await expect(alone({ paths: ["/"] })).rejects.toThrow(
			"prerender: the server was not built, so there is no server to start. Run `vite build --app`",
		);
		expect(await written("kept.txt")).toBe("of the last build");

		// A command of the app's own may start a server that this build has
		// no part in: that is the command's to say.
		await expect(
			alone({ paths: ["/"], command: "node exits.mjs" }),
		).rejects.toThrow("the server stopped before it answered (exit code 3)");
	});

	it("fails the build when the command ends without a server, with what it wrote", async () => {
		const failed = build({ paths: ["/"], command: "node exits.mjs" });

		await expect(failed).rejects.toThrow(
			"the server stopped before it answered (exit code 3)",
		);
		await expect(failed).rejects.toThrow("no server here");
	});

	it("fails the build when nothing answers in time", async () => {
		const port = await freePort();

		await expect(
			build({
				paths: ["/"],
				command: false,
				url: `http://localhost:${port}`,
				timeout: 300,
			}),
		).rejects.toThrow(
			`nothing answered at http://localhost:${port}/ within 0.3 seconds`,
		);
	});

	it("refuses what is no path, and no command without an address", () => {
		expect(() => prerender({ paths: ["pricing"] })).toThrow(
			'"pricing" is not a valid page path',
		);
		expect(() => prerender({ paths: ["/pricing?plan=a"] })).toThrow(
			"is not a valid page path",
		);
		expect(() => prerender({ paths: ["/"], command: false })).toThrow(
			"`url` is required when `command` is false",
		);
	});
});
