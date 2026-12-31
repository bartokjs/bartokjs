// An app without a server (`spa/`, `pages({ spa: true })`), for each
// renderer: in Vite's development server, and built and sent by
// `vite preview`, which answers every path that has no file with
// `index.html`, as a static host told to do so does. No server of the app
// runs in either.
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

const ROOT = path.join(import.meta.dirname, "spa");
const VITE = path.join(import.meta.dirname, "node_modules/vite/bin/vite.js");

const listed = (value: string | undefined, all: string[]) =>
	value ? value.split(",").filter((name) => all.includes(name)) : all;
const RENDERERS = listed(process.env.TEST_RENDERERS, ["react", "preact"]);

const browser: Browser | undefined = await chromium.launch().catch(() => {
	console.warn(
		"Skipping the tests of the app without a server: Playwright has no browser. " +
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

// Runs Vite in the app's folder. What it writes is kept, for when
// something goes wrong.
function vite(args: string[], env: Record<string, string>) {
	const output: string[] = [];
	const child = spawn(process.execPath, [VITE, ...args], {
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

// Each once more with localized addresses for some of its pages
// (`ADDRESSES=1`), where the browser finds every page with the finder of
// those in the place of the compiled one.
for (const renderer of RENDERERS) {
	for (const dev of [true, false]) {
		for (const localized of [false, true]) {
			suite(renderer, dev, localized);
		}
	}
}

function suite(renderer: string, dev: boolean, localized: boolean) {
	const title = `${renderer}, an app without a server${localized ? " and with localized routes" : ""}, ${dev ? "in development" : "built"}`;
	// The build's folder, as `vite.config.ts` names it.
	const name = localized ? `${renderer}.localized` : renderer;
	describe.skipIf(!browser)(title, () => {
		let host: string;
		let server: ChildProcess | undefined;
		let context: BrowserContext;
		let page: Page;
		let errors: string[] = [];
		// What the browser asked for besides the app's modules.
		let asked: string[] = [];

		beforeAll(async () => {
			const port = await freePort();
			host = `http://localhost:${port}`;
			const env = {
				RENDERER: renderer,
				ADDRESSES: localized ? "1" : "",
				NODE_ENV: dev ? "development" : "production",
			};
			const listen = ["--port", String(port), "--strictPort"];

			if (!dev) {
				fs.rmSync(path.join(ROOT, `dist/${name}`), {
					recursive: true,
					force: true,
				});
				const building = vite(["build"], env);
				if ((await building.exited) !== 0) {
					throw new Error("The build failed:\n" + building.output.join(""));
				}
			}

			const started = vite(
				dev ? ["serve", ...listen] : ["preview", ...listen],
				env,
			);
			server = started.child;
			const until = Date.now() + 60_000;
			for (;;) {
				const answered = await fetch(host).then(
					(response) => response.ok,
					() => false,
				);
				if (answered) break;
				if (Date.now() > until || started.child.exitCode !== null) {
					throw new Error("Vite did not start:\n" + started.output.join(""));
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
				const { pathname } = new URL(request.url());
				if (
					pathname.startsWith("/_app/data") ||
					pathname.startsWith("/_app/fn")
				) {
					asked.push(pathname);
				}
			});
		});

		afterAll(async () => {
			await context?.close();
			server?.kill();
		});

		async function open(url: string) {
			errors = [];
			asked = [];
			await page.goto(host + url);
		}

		test("has nothing of a server in what was built", () => {
			if (dev) return;
			const built = fs.readdirSync(path.join(ROOT, `dist/${name}`));
			expect(built.sort()).toEqual(["_app", "index.html"]);
		});

		test("answers every path with the same document, which has no page in it", async () => {
			const documents = await Promise.all(
				["/", "/users/7", "/no/such/page"].map((at) =>
					fetch(host + at, { headers: { accept: "text/html" } }).then(
						async (response) => ({
							status: response.status,
							html: await response.text(),
						}),
					),
				),
			);

			for (const { status, html } of documents) {
				expect(status).toBe(200);
				expect(html).toContain(`<!-- The browser renders the pages here. -->`);
				expect(html).toContain(`<title>The app without a server</title>`);
				expect(html).toContain(
					`<meta name="bartok-pages-head-end" content="">`,
				);
				expect(html).not.toContain("bartok-pages-data");
			}
			expect(new Set(documents.map(({ html }) => html)).size).toBe(1);
		});

		test("renders the page of the address, with the data of its load and its head", async () => {
			await open("/users/7");
			await expect
				.poll(() => page.locator("h1").textContent())
				.toBe("User: Ada");
			expect(await page.title()).toBe("User 7: Ada");
			// The head took the document's own title, and added none.
			expect(await page.locator("title").count()).toBe(1);
			expect(await page.locator("#layout").getAttribute("data-born-in")).toBe(
				"text/html",
			);
			expect(asked).toEqual([]);
			expect(errors).toEqual([]);
		});

		test("runs a load of both sides in the browser, at the start and on a navigation", async () => {
			await open("/books/8");
			await expect
				.poll(() => page.locator("h1").textContent())
				.toBe("Book: Emma, loaded in the browser");
			expect(await page.title()).toBe("Emma");
			// From the before-load of both sides of the layout around it.
			expect(await page.locator("#shelf").textContent()).toBe(
				"On the browser's shelf",
			);
			// What the load said of the common data, which the layout shows.
			expect(await page.locator("#section").textContent()).toBe("Books: Emma");

			await page.click("#to-book");
			await expect
				.poll(() => page.locator("h1").textContent())
				.toBe("Book: Dune, loaded in the browser");
			expect(await page.locator("#section").textContent()).toBe("Books: Dune");
			expect(asked).toEqual([]);
			expect(errors).toEqual([]);
		});

		test("a load that declines leaves the address to the next page, and one that rewrites shows the page of another, for a document and on a navigation", async () => {
			await open("/books/0");
			await expect
				.poll(() => page.locator("h1").textContent())
				.toBe("Not found");
			expect(await page.title()).toBe("Not found");
			expect(new URL(page.url()).pathname).toBe("/books/0");

			await open("/books/9");
			await expect
				.poll(() => page.locator("h1").textContent())
				.toBe("Book: Dune, loaded in the browser");
			expect(new URL(page.url()).pathname).toBe("/books/9");

			await page.evaluate(() => {
				(window as { kept?: boolean }).kept = true;
			});
			await page.click("#to-no-book");
			await expect
				.poll(() => page.locator("h1").textContent())
				.toBe("Not found");
			expect(new URL(page.url()).pathname).toBe("/books/0");

			await page.click("#to-book");
			await expect
				.poll(() => page.locator("h1").textContent())
				.toBe("Book: Dune, loaded in the browser");
			await page.click("#to-other-book");
			await expect.poll(() => page.url()).toBe(host + "/books/9");
			await expect
				.poll(() => page.locator("h1").textContent())
				.toBe("Book: Dune, loaded in the browser");
			expect(await page.title()).toBe("Dune");

			expect(
				await page.evaluate(() => (window as { kept?: boolean }).kept),
			).toBe(true);
			expect(asked).toEqual([]);
			expect(errors).toEqual([]);
		});

		test("a guard of the browser that declines leaves the address to the next page", async () => {
			await open("/");
			await page.evaluate(() => localStorage.setItem("signed-in", "never"));
			await page.click("#to-private");
			await expect
				.poll(() => page.locator("h1").textContent())
				.toBe("Not found");
			expect(new URL(page.url()).pathname).toBe("/private");
			expect(await page.locator("#private").count()).toBe(0);

			// The same for the document.
			await page.reload();
			await expect
				.poll(() => page.locator("h1").textContent())
				.toBe("Not found");
			await page.evaluate(() => localStorage.removeItem("signed-in"));
			expect(asked).toEqual([]);
			expect(errors).toEqual([]);
		});

		test("navigates without loading a document", async () => {
			await open("/");
			await expect.poll(() => page.locator("h1").textContent()).toBe("Home");
			expect(await page.title()).toBe("Home");
			await page.evaluate(() => {
				(window as { kept?: boolean }).kept = true;
			});

			await page.click("#to-user");
			await expect
				.poll(() => page.locator("h1").textContent())
				.toBe("User: Ada");
			expect(new URL(page.url()).pathname).toBe("/users/7");
			expect(await page.title()).toBe("User 7: Ada");

			await page.click("#to-nowhere");
			await expect
				.poll(() => page.locator("h1").textContent())
				.toBe("Not found");
			expect(await page.title()).toBe("Not found");

			await page.goBack();
			await expect
				.poll(() => page.locator("h1").textContent())
				.toBe("User: Ada");
			expect(
				await page.evaluate(() => (window as { kept?: boolean }).kept),
			).toBe(true);
			expect(asked).toEqual([]);
			expect(errors).toEqual([]);
		});

		test("takes a slash off the end of a page's path, at the start and on a navigation", async () => {
			await open("/users/7/?a=1");
			await expect
				.poll(() => page.locator("h1").textContent())
				.toBe("User: Ada");
			expect(page.url()).toBe(host + "/users/7?a=1");

			await page.click("#to-home");
			await expect.poll(() => page.locator("h1").textContent()).toBe("Home");
			await page.locator("#to-user").evaluate((link) => {
				(link as HTMLAnchorElement).href = "/users/7/";
			});
			await page.click("#to-user");
			await expect
				.poll(() => page.locator("h1").textContent())
				.toBe("User: Ada");
			expect(page.url()).toBe(host + "/users/7");
			expect(errors).toEqual([]);
		});

		test("shows the catch-all page at an address that has no other page", async () => {
			await open("/no/such/page");
			await expect
				.poll(() => page.locator("h1").textContent())
				.toBe("Not found");
			expect(errors).toEqual([]);
		});

		test.skipIf(!localized)(
			"renders a page at its address in each language, and navigates between them",
			async () => {
				await open("/intl/tr/hakkinda");
				await expect
					.poll(() => page.locator("h1").textContent())
					.toBe("Hakkında");
				expect(await page.title()).toBe("Hakkında");
				await page.evaluate(() => {
					(window as { kept?: boolean }).kept = true;
				});

				expect(await page.locator("#about-in-en").getAttribute("href")).toBe(
					"/intl/about",
				);
				await page.click("#about-in-en");
				await expect.poll(() => page.locator("h1").textContent()).toBe("About");
				expect(page.url()).toBe(host + "/intl/about");

				// The home page of a language, at the language's prefix.
				await page.goto(host + "/intl/tr");
				await expect
					.poll(() => page.locator("h1").textContent())
					.toBe("Hoş geldiniz");
				await page.click("#to-about");
				await expect
					.poll(() => page.locator("h1").textContent())
					.toBe("Hakkında");
				expect(page.url()).toBe(host + "/intl/tr/hakkinda");
				expect(asked).toEqual([]);
				expect(errors).toEqual([]);
			},
		);

		test.skipIf(!localized)(
			"shows the catch-all page at a page's own path, at the start and on a navigation",
			async () => {
				// As a server answers there: the path is no address of the page.
				await open("/intl/tr/about?a=1");
				await expect
					.poll(() => page.locator("h1").textContent())
					.toBe("Not found");
				expect(page.url()).toBe(host + "/intl/tr/about?a=1");

				await open("/intl/tr/hakkinda");
				await expect
					.poll(() => page.locator("h1").textContent())
					.toBe("Hakkında");
				await page.evaluate(() => {
					(window as { kept?: boolean }).kept = true;
				});
				await page.click("#to-own-path");
				await expect
					.poll(() => page.locator("h1").textContent())
					.toBe("Not found");
				expect(page.url()).toBe(host + "/intl/tr/about?from=own");
				expect(
					await page.evaluate(() => (window as { kept?: boolean }).kept),
				).toBe(true);
				expect(errors).toEqual([]);
			},
		);

		test.skipIf(!localized)(
			"shows the catch-all page at a path of no language",
			async () => {
				await open("/intl/xx/about");
				await expect
					.poll(() => page.locator("h1").textContent())
					.toBe("Not found");
				// English has no prefix, so its tag is a path as any other.
				await open("/intl/en/about");
				await expect
					.poll(() => page.locator("h1").textContent())
					.toBe("Not found");
				expect(page.url()).toBe(host + "/intl/en/about");
				expect(errors).toEqual([]);
			},
		);

		test.skipIf(!localized)(
			"shows a catch-all page after the language at a path without a language, in the visitor's language",
			async () => {
				const heading = (on: Page) =>
					on
						.locator("h1")
						.evaluate((h1) => [h1.getAttribute("lang"), h1.textContent]);

				// Playwright's browser prefers English unless it is told.
				await open("/shop/nope");
				await expect
					.poll(() => heading(page))
					.toEqual(["en", "Not in the shop: /nope"]);
				expect(await page.title()).toBe("Not in the shop");
				// A path with a language has that language's page.
				await open("/shop/tr/nope");
				await expect
					.poll(() => heading(page))
					.toEqual(["tr", "Dükkânda yok: /nope"]);
				expect(errors).toEqual([]);

				// What the visitor chose comes before the browser's languages
				// (`src/language.ts`). It is read for each path, so a choice
				// that was made on this page counts on the next navigation.
				await open("/shop/en");
				await expect.poll(() => page.locator("h1").textContent()).toBe("Shop");
				await page.evaluate(() => {
					document.cookie = "lang=tr; path=/";
				});
				await page.click("#to-missing");
				await expect
					.poll(() => heading(page))
					.toEqual(["tr", "Dükkânda yok: /sold/out"]);
				// And for a document, and not where the path has a language.
				await open("/shop/nope");
				await expect
					.poll(() => heading(page))
					.toEqual(["tr", "Dükkânda yok: /nope"]);
				await open("/shop/en/nope");
				await expect
					.poll(() => heading(page))
					.toEqual(["en", "Not in the shop: /nope"]);
				// A choice that is no language of the page's leaves it to the
				// browser's languages.
				await page.evaluate(() => {
					document.cookie = "lang=de; path=/";
				});
				await open("/shop/nope");
				await expect
					.poll(() => heading(page))
					.toEqual(["en", "Not in the shop: /nope"]);
				await page.evaluate(() => {
					document.cookie = "lang=; path=/; max-age=0";
				});
				expect(errors).toEqual([]);

				const turkish = await browser!.newContext({ locale: "tr-TR" });
				try {
					const other = await turkish.newPage();
					const failed: string[] = [];
					other.on("pageerror", (error) => failed.push(error.message));
					await other.goto(host + "/shop/nope/x/");
					await expect
						.poll(() => heading(other))
						.toEqual(["tr", "Dükkânda yok: /nope/x"]);
					await other.goto(host + "/shop/en/nope");
					await expect
						.poll(() => heading(other))
						.toEqual(["en", "Not in the shop: /nope"]);

					// And on a navigation, without another document.
					await other.goto(host + "/shop/en");
					await expect
						.poll(() => other.locator("h1").textContent())
						.toBe("Shop");
					await other.evaluate(() => {
						(window as { kept?: boolean }).kept = true;
					});
					await other.click("#to-missing");
					await expect
						.poll(() => heading(other))
						.toEqual(["tr", "Dükkânda yok: /sold/out"]);
					expect(other.url()).toBe(host + "/shop/sold/out");
					expect(
						await other.evaluate(() => (window as { kept?: boolean }).kept),
					).toBe(true);
					expect(failed).toEqual([]);
				} finally {
					await turkish.close();
				}
			},
		);

		test("follows a redirect of a before-load of the browser, at the start and on a navigation", async () => {
			await open("/private");
			await expect.poll(() => page.locator("h1").textContent()).toBe("Home");
			expect(page.url()).toBe(host + "/?from=private");

			await page.evaluate(() => localStorage.setItem("signed-in", "yes"));
			await page.click("#to-private");
			await expect.poll(() => page.locator("h1").textContent()).toBe("Private");
			expect(new URL(page.url()).pathname).toBe("/private");

			await page.evaluate(() => localStorage.removeItem("signed-in"));
			await page.click("#to-home");
			await expect.poll(() => page.locator("h1").textContent()).toBe("Home");
			await page.click("#to-private");
			await expect.poll(() => page.url()).toBe(host + "/?from=private");
			expect(asked).toEqual([]);
			expect(errors).toEqual([]);
		});
	});
}
