// An app with localized routes (`localized/`, `pages({ addresses })`), for
// each renderer: in Vite's development server, and built, with its own
// server on Node. Its pages are under `[lang]`, and their addresses have
// English without a prefix and Turkish with words of its own.
//
// `TEST_RENDERERS` names the renderers, as for `ci.test.ts`.
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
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
		let server: ChildProcess | undefined;
		let context: BrowserContext;
		let page: Page;
		let errors: string[] = [];
		// What the browser asked the server for: data, and functions.
		let asked: string[] = [];

		beforeAll(async () => {
			const port = await freePort();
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
				const building = node([VITE, "build", "--app"], env);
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
		async function open(url: string) {
			errors = [];
			asked = [];
			await page.goto(host + url);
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

		test("the server redirects a page's own path to the page's address", async () => {
			expect(await get("/tr/about?x=1")).toMatchObject({
				status: 308,
				location: "/tr/hakkinda?x=1",
			});
			expect(await get("/en/products/5")).toMatchObject({
				status: 308,
				location: "/products/5",
			});
			expect(await get("/tr/hakkinda/")).toMatchObject({
				status: 308,
				location: "/tr/hakkinda",
			});
			// No language of the app: the catch-all page.
			const none = await get("/xx/about");
			expect(none.status).toBe(404);
			expect(none.html).toContain("<h1>Not found</h1>");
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
			expect(await to("/auto", "tr")).toEqual([302, "/tr"]);
			expect(await to("/auto/products/5", "tr")).toEqual([
				302,
				"/tr/urunler/5",
			]);
			// No page: the catch-all, and no redirect.
			expect((await to("/auto/nothing", "tr"))[0]).toBe(404);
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

		test("a link to a page's own path goes to the page's address, without a request for the path", async () => {
			await open("/tr");
			await expect.poll(heading).toBe("Home");

			await page.click("#to-own-path");
			await expect.poll(heading).toBe("Hakkında");
			expect(page.url()).toBe(host + "/tr/hakkinda?from=own");
			expect(asked).toEqual(["/_app/data/tr/hakkinda/data.json?from=own"]);

			// With a slash at the end too, which the app takes off.
			await page.click("#to-home");
			await expect.poll(heading).toBe("Home");
			await page.locator("#to-own-path").evaluate((link) => {
				(link as HTMLAnchorElement).href = "/tr/about/";
			});
			await page.click("#to-own-path");
			await expect.poll(heading).toBe("Hakkında");
			expect(page.url()).toBe(host + "/tr/hakkinda");

			expect(await kept()).toBe(true);
			expect(errors).toEqual([]);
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

			// The function has one path for each language, and no address.
			expect(asked).toHaveLength(2);
			expect(asked[0]).toMatch(/^\/_app\/fn\/tr\/\w+$/);
			expect(asked[1]).toBe(asked[0]!.replace("/tr/", "/en/"));
			expect(errors).toEqual([]);
		});

		test("a document at a page's own path is the one of the page's address", async () => {
			await open("/en/products/5/");
			await expect.poll(heading).toBe("Product 5");
			expect(page.url()).toBe(host + "/products/5");
			expect(errors).toEqual([]);
		});

		test("a path of no language has the catch-all page, in the browser as on the server", async () => {
			await open("/");
			await expect.poll(heading).toBe("Home");
			expect(await language()).toBe("en");

			await page.click("#to-nowhere");
			await expect.poll(heading).toBe("Not found");
			expect(new URL(page.url()).pathname).toBe("/xx/about");
			expect(await kept()).toBe(true);
		});
	});
}
