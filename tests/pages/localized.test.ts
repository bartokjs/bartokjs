// An app with localized routes (`localized/`, `pages({ addresses })`), for
// each renderer: in Vite's development server, and built, with its own
// server on Node. Its pages are under `[lang]`, and their addresses have
// English without a prefix and Turkish with words of its own.
//
// `TEST_RENDERERS` names the renderers, as for `ci.test.ts`.
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import { createServer } from "node:net";
import path from "node:path";
import {
	chromium,
	type Browser,
	type BrowserContext,
	type Page,
} from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

const ROOT = path.join(import.meta.dirname, "localized");
const VITE = path.join(import.meta.dirname, "node_modules/vite/bin/vite.js");

const listed = (value: string | undefined, all: string[]) =>
	value ? value.split(",").filter((name) => all.includes(name)) : all;
const RENDERERS = listed(process.env.TEST_RENDERERS, ["react", "preact"]);

const browser: Browser | undefined = await chromium.launch().catch(() => {
	console.warn(
		"Skipping the tests of the app with localized routes: Playwright has no browser. " +
			"`pnpm exec playwright install --only-shell chromium` gets one.",
	);
	return undefined;
});

afterAll(async () => {
	await browser?.close();
});

function freePort(): Promise<number> {
	return new Promise((resolve, reject) => {
		const server = createServer();
		server.on("error", reject);
		server.listen(0, "localhost", () => {
			const { port } = server.address() as { port: number };
			server.close(() => resolve(port));
		});
	});
}

// Runs a program of Node in the app's folder. What it writes is kept, for
// when something goes wrong.
function node(args: string[], env: Record<string, string>) {
	const output: string[] = [];
	const child = spawn(process.execPath, args, {
		cwd: ROOT,
		env: { ...process.env, ...env },
		stdio: ["ignore", "pipe", "pipe"],
	});
	child.stdout.on("data", (chunk: Buffer) => output.push(String(chunk)));
	child.stderr.on("data", (chunk: Buffer) => output.push(String(chunk)));
	const exited = new Promise<number | null>((resolve) =>
		child.on("exit", resolve),
	);
	return { child, output, exited };
}

for (const renderer of RENDERERS) {
	for (const dev of [true, false]) {
		suite(renderer, dev);
	}
}

function suite(renderer: string, dev: boolean) {
	const title = `${renderer}, an app with localized routes, ${dev ? "in development" : "built"}`;
	describe.skipIf(!browser)(title, () => {
		let host: string;
		let port: number;
		let server: ChildProcess | undefined;
		let context: BrowserContext;
		let page: Page;
		let errors: string[] = [];
		// What the browser asked the server for: data, and functions.
		let asked: string[] = [];

		beforeAll(async () => {
			port = await freePort();
			host = `http://localhost:${port}`;
			const env = {
				RENDERER: renderer,
				NODE_ENV: dev ? "development" : "production",
				PORT: String(port),
			};

			if (!dev) {
				fs.rmSync(path.join(ROOT, `dist/${renderer}`), {
					recursive: true,
					force: true,
				});
				const building = node([VITE, "build"], env);
				if ((await building.exited) !== 0) {
					throw new Error("The build failed:\n" + building.output.join(""));
				}
			}

			const started = dev
				? node([VITE, "serve", "--port", String(port), "--strictPort"], env)
				: node([`dist/${renderer}/server/entry.server.${renderer}.js`], env);
			server = started.child;
			const until = Date.now() + 60_000;
			for (;;) {
				const answered = await fetch(host).then(
					(response) => response.ok,
					() => false,
				);
				if (answered) break;
				if (Date.now() > until || started.child.exitCode !== null) {
					throw new Error(
						"The server did not start:\n" + started.output.join(""),
					);
				}
				await new Promise((resolve) => setTimeout(resolve, 100));
			}

			context = await browser!.newContext();
			page = await context.newPage();
			page.on("console", (message) => {
				if (message.type() === "error") errors.push(message.text());
			});
			page.on("pageerror", (error) => errors.push(error.message));
			page.on("request", (request) => {
				const { pathname, search } = new URL(request.url());
				if (
					pathname.startsWith("/_app/data") ||
					pathname.startsWith("/_app/fn")
				) {
					asked.push(pathname + search);
				}
			});
		});

		afterAll(async () => {
			await context?.close();
			server?.kill();
		});

		// Opens a document, and marks it: a navigation that loads no document
		// leaves the mark.
		async function open(url: string, origin = host) {
			errors = [];
			asked = [];
			await page.goto(origin + url);
			await page.locator("body.hydrated").waitFor();
			await page.evaluate(() => {
				(window as { kept?: boolean }).kept = true;
			});
		}
		const kept = () =>
			page.evaluate(() => (window as { kept?: boolean }).kept === true);
		const heading = () => page.locator("h1").textContent();
		const language = () => page.evaluate(() => document.documentElement.lang);

		const get = async (at: string) => {
			const response = await fetch(host + at, { redirect: "manual" });
			return {
				status: response.status,
				location: response.headers.get("location"),
				html: await response.text(),
			};
		};

		// A request for another host of this server, which the resolver of
		// the machine may not know: by the header alone.
		const getAs = (name: string, at: string, language?: string) =>
			new Promise<{ status: number; location: string | null; html: string }>(
				(resolve, reject) => {
					http
						.get(
							{
								host: "localhost",
								port,
								path: at,
								headers: {
									host: `${name}:${port}`,
									...(language !== undefined && {
										"accept-language": language,
									}),
								},
							},
							(response) => {
								let html = "";
								response.setEncoding("utf8");
								response.on("data", (chunk: string) => (html += chunk));
								response.on("end", () =>
									resolve({
										status: response.statusCode!,
										location: response.headers.location ?? null,
										html,
									}),
								);
							},
						)
						.on("error", reject);
				},
			);

		test("the server answers at each address of a page, in the address's language", async () => {
			const en = await get("/about");
			expect(en.status).toBe(200);
			expect(en.html).toContain(`<html lang="en">`);
			expect(en.html).toContain("<h1>About</h1>");
			expect(en.html).toContain(`href="/products/5"`);

			const tr = await get("/tr/hakkinda");
			expect(tr.status).toBe(200);
			expect(tr.html).toContain(`<html lang="tr">`);
			expect(tr.html).toContain("<h1>Hakkında</h1>");
			expect(tr.html).toContain(`href="/tr/urunler/5"`);

			expect((await get("/")).html).toContain(`<html lang="en">`);
			expect((await get("/tr")).html).toContain(`<html lang="tr">`);
		});

		test("the server has no page at a page's own path, but the catch-all page", async () => {
			// In the language of the path, where the path has one.
			const own = await get("/tr/about?x=1");
			expect(own).toMatchObject({ status: 404, location: null });
			expect(own.html).toContain(`<html lang="tr">`);
			expect(own.html).toContain("<h1>Not found</h1>");
			// English has no prefix, so its tag is a path as any other.
			for (const at of ["/en/products/5", "/en/about?from=a"]) {
				const none = await get(at);
				expect(none, at).toMatchObject({ status: 404, location: null });
				expect(none.html, at).toContain(`<html lang="en">`);
			}
			expect(await get("/tr/hakkinda/")).toMatchObject({
				status: 308,
				location: "/tr/hakkinda",
			});
			// No language of the app: the catch-all page, which is in the
			// folder of the languages and so has one. Here it is English, the
			// language without a prefix, and never what the path began with.
			const none = await get("/xx/about");
			expect(none.status).toBe(404);
			expect(none.html).toContain("<h1>Not found</h1>");
			expect(none.html).toContain(`<html lang="en">`);
			// Under a language's prefix it is that language's.
			const missing = await get("/tr/nothing");
			expect(missing.status).toBe(404);
			expect(missing.html).toContain(`<html lang="tr">`);
		});

		test("the server redirects a negotiated address to the visitor's language", async () => {
			const to = async (at: string, language: string) => {
				const response = await fetch(host + at, {
					redirect: "manual",
					headers: { "accept-language": language },
				});
				return [response.status, response.headers.get("location")];
			};

			expect(await to("/auto/about?x=1", "tr-TR, en;q=0.5")).toEqual([
				302,
				"/tr/hakkinda?x=1",
			]);
			expect(await to("/auto/about", "de")).toEqual([302, "/about"]);
			// The query string, as the address's own function writes it.
			expect(await to("/auto/about?from=a&x=1", "tr")).toEqual([
				302,
				"/tr/hakkinda?nereden=a&x=1",
			]);
			expect(await to("/auto/about?from=a", "en")).toEqual([
				302,
				"/about?from=a",
			]);
			expect(await to("/auto", "tr")).toEqual([302, "/tr"]);
			expect(await to("/auto/products/5", "tr")).toEqual([
				302,
				"/tr/urunler/5",
			]);
			// No page: the catch-all page, where the path is. It is
			// redirected nowhere, and on this host it is English.
			expect(await to("/auto/nothing", "tr")).toEqual([404, null]);
		});

		test("the server redirects a negotiated address to the language that the visitor chose", async () => {
			const to = async (at: string, cookie: string) => {
				const response = await fetch(host + at, {
					redirect: "manual",
					headers: { "accept-language": "en", cookie },
				});
				return [response.status, response.headers.get("location")];
			};

			// The app's own function (`src/localized.server.ts`), before the
			// header.
			expect(await to("/auto/about", "lang=tr")).toEqual([302, "/tr/hakkinda"]);
			expect(await to("/auto/about", "lang=de")).toEqual([302, "/about"]);
		});

		test("a chain of an address is before the page and before its data", async () => {
			const status = async (at: string, closed: boolean) =>
				(
					await fetch(host + at, {
						headers: closed ? { "x-closed": "1" } : {},
					})
				).status;

			for (const at of ["/tr/urunler/5", "/_app/data/tr/urunler/5/data.json"]) {
				expect(await status(at, false), at).toBe(200);
				expect(await status(at, true), at).toBe(404);
			}
			// Another language's addresses have no such chain.
			for (const at of ["/products/5", "/_app/data/products/5/data.json"]) {
				expect(await status(at, true), at).toBe(200);
			}
		});

		test("a link to a negotiated address loads the document that the server redirects to", async () => {
			await open("/tr/hakkinda");
			await page.click("#to-auto");
			// The browser of the tests asks for English.
			await expect.poll(() => new URL(page.url()).pathname).toBe("/about");
			await page.locator("body.hydrated").waitFor();
			expect(new URL(page.url()).search).toBe("?from=auto");
			expect(await heading()).toBe("About");
			expect(await kept()).toBe(false);
			expect(errors).toEqual([]);
		});

		test("a page has the links to its other languages in its head, and keeps them up to date", async () => {
			const hreflang = () =>
				page.evaluate(() =>
					[
						...document.head.querySelectorAll<HTMLLinkElement>(
							'link[rel="alternate"]',
						),
					].map((link) => [link.hreflang, link.getAttribute("href")]),
				);
			const links = (id: string) => [
				["en", `${host}/products/${id}`],
				["tr", `${host}/tr/urunler/${id}`],
				["fr", `http://fr.localhost:${port}/products/${id}`],
				["x-default", `${host}/auto/products/${id}`],
			];

			const served = await get("/tr/urunler/5");
			expect(served.html).toContain(
				`<link rel="alternate" hreflang="en" href="${host}/products/5"`,
			);

			await open("/tr/urunler/5");
			expect(await hreflang()).toEqual(links("5"));

			// Another page has none, and the first one has its own again.
			await page.click("#to-about");
			await expect.poll(heading).toBe("Hakkında");
			expect(await hreflang()).toEqual([]);
			await page.goBack();
			await expect.poll(heading).toBe("Ürün 5");
			expect(await hreflang()).toEqual(links("5"));

			expect(await kept()).toBe(true);
			expect(errors).toEqual([]);
		});

		test("the server answers for a language on its own host, and redirects there with its port", async () => {
			const fr = await getAs("fr.localhost", "/a-propos");
			expect(fr.status).toBe(200);
			expect(fr.html).toContain(`<html lang="fr">`);
			expect(fr.html).toContain("<h1>À propos</h1>");
			// Its own pages by their paths.
			expect(fr.html).toContain(`href="/products/5"`);
			expect((await getAs("fr.localhost", "/")).html).toContain(
				`<html lang="fr">`,
			);
			// A language without a host is on this one too, and English is not.
			expect((await getAs("fr.localhost", "/tr/hakkinda")).html).toContain(
				`<html lang="tr">`,
			);
			expect((await getAs("fr.localhost", "/about")).status).toBe(404);
			expect((await get("/a-propos")).status).toBe(404);

			// The page's own path is no page, on the other host and on its own.
			expect(await get("/fr/about?x=1")).toMatchObject({
				status: 404,
				location: null,
			});
			expect(await getAs("fr.localhost", "/fr/about")).toMatchObject({
				status: 404,
				location: null,
			});
			expect(await getAs("fr.localhost", "/en/about")).toMatchObject({
				status: 404,
				location: null,
			});

			// The path that redirects to the visitor's language.
			expect(await getAs("localhost", "/auto/about", "fr")).toMatchObject({
				status: 302,
				location: `//fr.localhost:${port}/a-propos`,
			});
			expect(await getAs("fr.localhost", "/auto/about", "fr")).toMatchObject({
				status: 302,
				location: "/a-propos",
			});
		});

		test("the browser navigates on a language's own host, and loads a document for another host", async () => {
			const fr = `http://fr.localhost:${port}`;
			await open("/a-propos", fr);
			expect(await language()).toBe("fr");
			expect(await heading()).toBe("À propos");

			// On this host, without a document.
			await page.click("#to-product");
			await expect.poll(heading).toBe("Produit 5");
			expect(page.url()).toBe(fr + "/products/5");
			expect(asked).toEqual(["/_app/data/products/5/data.json"]);
			expect(await kept()).toBe(true);

			// The other host is another site, and its link has the port.
			expect(await page.locator("#in-en").getAttribute("href")).toBe(
				`//localhost:${port}/products/5`,
			);
			await page.click("#in-en");
			await expect.poll(() => page.url()).toBe(host + "/products/5");
			await page.locator("body.hydrated").waitFor();
			expect(await heading()).toBe("Product 5");
			expect(await kept()).toBe(false);
			expect(await page.locator("#in-fr").getAttribute("href")).toBe(
				`//fr.localhost:${port}/products/5`,
			);
			expect(errors).toEqual([]);
		});

		test("the build wrote the page of an address as a file, with its data", async () => {
			if (dev) return;
			const client = path.join(ROOT, `dist/${renderer}/client`);
			expect(fs.existsSync(path.join(client, "tr/hakkinda.html"))).toBe(true);
			expect(
				fs.existsSync(path.join(client, "_app/data/tr/hakkinda/data.json")),
			).toBe(true);
			// And the server sends the file.
			const response = await fetch(host + "/tr/hakkinda");
			expect(await response.text()).toBe(
				fs.readFileSync(path.join(client, "tr/hakkinda.html"), "utf8"),
			);
		});

		test("a page that the build wrote was rendered for its path alone, whatever query string it is opened with", async () => {
			const rendered = () => page.locator("#rendered-for").textContent();

			// A page of the server is rendered for each request.
			await open("/about?from=a");
			expect(await rendered()).toBe("/about?from=a");
			expect(errors).toEqual([]);
			if (dev) return;

			// The file is the same at every query string, and the browser
			// takes it over as what it is.
			const file = fs.readFileSync(
				path.join(ROOT, `dist/${renderer}/client/tr/hakkinda.html`),
				"utf8",
			);
			expect(file).toContain('<p id="rendered-for">/tr/hakkinda</p>');
			await open("/tr/hakkinda?from=a");
			expect(new URL(page.url()).search).toBe("?from=a");
			expect(await rendered()).toBe("/tr/hakkinda");
			expect(errors).toEqual([]);

			// A navigation to the same address is the browser's to render,
			// and it renders the page for the address that it is at.
			await page.click("#switch-en");
			await expect.poll(heading).toBe("About");
			await page.goBack();
			await expect.poll(heading).toBe("Hakkında");
			expect(await rendered()).toBe("/tr/hakkinda?from=a");
			expect(errors).toEqual([]);
		});

		test("the build wrote a 404.html for each language's folder, in that language", () => {
			if (dev) return;
			const client = path.join(ROOT, `dist/${renderer}/client`);
			const english = fs.readFileSync(path.join(client, "404.html"), "utf8");
			const turkish = fs.readFileSync(path.join(client, "tr/404.html"), "utf8");
			for (const [document, lang] of [
				[english, "en"],
				[turkish, "tr"],
			] as const) {
				expect(document).toContain(`<html lang="${lang}"`);
				expect(document).toContain("<h1>Not found</h1>");
			}
			// The page says 404, and has no data file of its own.
			expect(fs.existsSync(path.join(client, "_app/data/tr/404"))).toBe(false);
		});

		test("a link that the build rendered as current is not current at another address", async () => {
			if (dev) return;
			// What a host of files does with a path without a page: the
			// nearest 404.html, which the build rendered at `/tr/404`.
			const file = fs.readFileSync(
				path.join(ROOT, `dist/${renderer}/client/tr/404.html`),
				"utf8",
			);
			const built = /<a [^>]*>/g;
			const switcher = file
				.match(built)!
				.find((tag) => tag.includes('id="switch-tr"'))!;
			expect(switcher).toContain('href="/tr/404"');
			expect(switcher).toContain('aria-current="page"');

			const at = host + "/tr/olmayan";
			await page.route(at, (route) =>
				route.fulfill({ status: 404, contentType: "text/html", body: file }),
			);
			try {
				await open("/tr/olmayan");
				expect(await page.locator("#asked").textContent()).toBe(
					"Asked for /tr/olmayan.",
				);
				// The page is told which URL it was written for, as the build
				// was: what it renders of that is the same in the browser.
				expect(file).toContain('<p id="written-for">Written for /tr/404.</p>');
				const written = () =>
					page.evaluate(() => [
						document.querySelector("#written-for")!.textContent,
						document.body.dataset.writtenFor,
					]);
				expect(await written()).toEqual(["Written for /tr/404.", "/tr/404"]);
				const current = () =>
					page.evaluate(() =>
						[...document.querySelectorAll("a[aria-current]")].map(
							(link) => link.id,
						),
					);
				// The link is to `/tr/404` still, which is not this address.
				await expect.poll(current).toEqual([]);

				// And the mark follows the address from here on.
				await page.click("#to-about");
				await expect.poll(heading).toBe("Hakkında");
				expect(await kept()).toBe(true);
				expect(await current()).toEqual(["to-about", "switch-tr"]);
				// The browser says that the document was a 404, and nothing
				// else: taking the page over found nothing amiss.
				expect(errors).toEqual([
					"Failed to load resource: the server responded with a status of 404 (Not Found)",
				]);
			} finally {
				await page.unroute(at);
			}
		});

		test("the browser takes over a page at its address, and navigates to another without loading a document", async () => {
			await open("/tr");
			await expect.poll(heading).toBe("Home");
			expect(await language()).toBe("tr");

			await page.click("#to-about");
			await expect.poll(heading).toBe("Hakkında");
			expect(new URL(page.url()).pathname).toBe("/tr/hakkinda");
			expect(await page.title()).toBe("Hakkında");

			await page.click("#to-product");
			await expect.poll(heading).toBe("Ürün 5");
			expect(new URL(page.url()).pathname).toBe("/tr/urunler/5");

			// Where the browser asked for the data: under the addresses.
			expect(asked).toEqual([
				"/_app/data/tr/hakkinda/data.json",
				"/_app/data/tr/urunler/5/data.json",
			]);
			expect(await kept()).toBe(true);
			expect(errors).toEqual([]);
		});

		test("the browser goes from one language to another, by the addresses that the server made", async () => {
			await open("/tr/urunler/5");
			await expect.poll(heading).toBe("Ürün 5");

			await page.click("#in-en");
			await expect.poll(heading).toBe("Product 5");
			expect(new URL(page.url()).pathname).toBe("/products/5");
			expect(await language()).toBe("en");
			expect(await page.locator("#to-about").getAttribute("href")).toBe(
				"/about",
			);

			await page.goBack();
			await expect.poll(heading).toBe("Ürün 5");
			expect(await language()).toBe("tr");
			expect(new URL(page.url()).pathname).toBe("/tr/urunler/5");

			expect(await kept()).toBe(true);
			expect(errors).toEqual([]);
		});

		test("a layout links to the page that is shown in each of its languages, by the page's pattern", async () => {
			const switcher = () =>
				page.evaluate(() =>
					[...document.querySelectorAll("#languages a")].map((link) => [
						link.textContent,
						link.getAttribute("href"),
					]),
				);
			const other = `//fr.localhost:${port}`;

			// The server renders the layout with the pattern of the request's
			// page.
			const served = await get("/tr/urunler/5");
			expect(/<a[^>]*id="switch-en"[^>]*>/.exec(served.html)?.[0]).toContain(
				`href="/products/5"`,
			);

			await open("/tr/urunler/5");
			expect(await switcher()).toEqual([
				["en", "/products/5"],
				["tr", "/tr/urunler/5"],
				["fr", other + "/products/5"],
			]);

			// Another page, of which the layout is told nothing but this.
			await page.click("#to-about");
			await expect.poll(heading).toBe("Hakkında");
			expect(await switcher()).toEqual([
				["en", "/about"],
				["tr", "/tr/hakkinda"],
				["fr", other + "/a-propos"],
			]);

			await page.click("#switch-en");
			await expect.poll(heading).toBe("About");
			expect(new URL(page.url()).pathname).toBe("/about");
			expect(await language()).toBe("en");

			expect(await kept()).toBe(true);
			expect(errors).toEqual([]);
		});

		test("a link to a page's own path shows the catch-all page, as the server does", async () => {
			await open("/tr");
			await expect.poll(heading).toBe("Home");

			await page.click("#to-own-path");
			await expect.poll(heading).toBe("Not found");
			// Where the link went, in the language of the path.
			expect(page.url()).toBe(host + "/tr/about?from=own");
			expect(await language()).toBe("tr");
			expect(asked).toEqual(["/_app/data/tr/about/data.json?from=own"]);

			expect(await kept()).toBe(true);
			// The browser's own word on the status of the page's data.
			expect(errors).toEqual([expect.stringContaining("status of 404")]);
		});

		test("a function of the server is called for the language of the page, and for another page's", async () => {
			await open("/tr/hakkinda");
			await page.click("#greet");
			await expect
				.poll(() => page.locator("#greeting").textContent())
				.toBe("Merhaba");

			await page.click("#greet-in-english");
			await expect
				.poll(() => page.locator("#greeting").textContent())
				.toBe("Hello");

			// The function has one path, and is told the language.
			expect(asked).toHaveLength(2);
			expect(asked[0]).toMatch(
				/^\/_app\/fn\/\w+\?_params=%7B%22lang%22%3A%22tr%22%7D$/,
			);
			expect(asked[1]).toBe(asked[0]!.replace("%22tr%22", "%22en%22"));
			expect(errors).toEqual([]);
		});

		test("a document at a page's own path is the catch-all page's", async () => {
			await open("/tr/about");
			await expect.poll(heading).toBe("Not found");
			expect(page.url()).toBe(host + "/tr/about");
			expect(await language()).toBe("tr");
			// The browser's own word on the status of the document.
			expect(errors).toEqual([expect.stringContaining("status of 404")]);
		});

		test("a path of no language has the catch-all page, in the browser as on the server", async () => {
			await open("/");
			await expect.poll(heading).toBe("Home");
			expect(await language()).toBe("en");

			await page.click("#to-nowhere");
			await expect.poll(heading).toBe("Not found");
			expect(new URL(page.url()).pathname).toBe("/xx/about");
			expect(await kept()).toBe(true);

			// The page has a part that the browser alone renders
			// (`ClientOnly`): at once on a navigation, and in the place of
			// the server's fallback in a document.
			expect(await page.locator("#asked").textContent()).toBe(
				"Asked for /xx/about.",
			);
			expect((await get("/xx/about")).html).toContain("Asked for a page.");
			await open("/xx/about");
			await expect
				.poll(() => page.locator("#asked").textContent())
				.toBe("Asked for /xx/about.");
			expect(await page.locator("#asked").count()).toBe(1);
		});

		test("on a host of no language, a path of no language has the catch-all page in the visitor's language", async () => {
			// English and French have a host each, and Turkish a prefix:
			// on any other host a path without that prefix is no
			// language's. The page is rendered there, without a redirect.
			const name = "elsewhere.localhost";
			const preferred = "tr-TR, tr;q=0.9, en;q=0.8";
			const turkish = await getAs(name, "/nothing/here", preferred);
			expect(turkish.status).toBe(404);
			expect(turkish.location).toBeNull();
			expect(turkish.html).toContain(`<html lang="tr">`);
			expect(turkish.html).toContain("<h1>Not found</h1>");
			expect((await getAs(name, "/nothing/here", "fr")).html).toContain(
				`<html lang="fr">`,
			);
			// The first language, for a visitor who prefers none of them.
			expect((await getAs(name, "/nothing/here", "de")).html).toContain(
				`<html lang="en">`,
			);
			expect((await getAs(name, "/about", "fr")).status).toBe(404);
			// On its own host a language has every such path.
			expect((await getAs("localhost", "/nothing", "tr")).html).toContain(
				`<html lang="en">`,
			);

			const visitor = await browser!.newContext({ locale: "tr-TR" });
			try {
				const other = await visitor.newPage();
				const failed: string[] = [];
				other.on("pageerror", (error) => failed.push(error.message));
				const lang = () => other.evaluate(() => document.documentElement.lang);
				await other.goto(`http://${name}:${port}/nothing/here`);
				await other.locator("body.hydrated").waitFor();
				expect(await lang()).toBe("tr");
				expect(await other.locator("h1").textContent()).toBe("Not found");
				// The page's other languages, as the layout links to them.
				expect(await other.locator("#switch-tr").getAttribute("href")).toBe(
					"/tr/nothing/here",
				);

				// The browser finds the page of such a path by the
				// visitor's languages, as the server does by the request's.
				await other.evaluate(() => {
					(window as { kept?: boolean }).kept = true;
				});
				await other.click("#to-nowhere");
				await expect
					.poll(() => new URL(other.url()).pathname)
					.toBe("/xx/about");
				await expect
					.poll(() => other.locator("h1").textContent())
					.toBe("Not found");
				expect(await lang()).toBe("tr");
				expect(
					await other.evaluate(() => (window as { kept?: boolean }).kept),
				).toBe(true);
				expect(failed).toEqual([]);
			} finally {
				await visitor.close();
			}
		});

		test("the catch-all page has an address in each language, with the path that was asked for", async () => {
			// The page is in the folder of the languages, so the layout's
			// links to the other languages are around it too. The console
			// has a line for each response with the status 404 here.
			await open("/tr/nothing/here");
			await expect.poll(heading).toBe("Not found");
			expect(await language()).toBe("tr");
			expect(
				await page.evaluate(() =>
					[...document.querySelectorAll("#languages a")].map((link) => [
						link.textContent,
						link.getAttribute("href"),
					]),
				),
			).toEqual([
				["en", "/nothing/here"],
				["tr", "/tr/nothing/here"],
				["fr", `//fr.localhost:${port}/nothing/here`],
			]);

			await page.click("#switch-en");
			await expect.poll(language).toBe("en");
			expect(new URL(page.url()).pathname).toBe("/nothing/here");
			expect(await heading()).toBe("Not found");
			expect(await kept()).toBe(true);
		});
	});
}
