// Static assets of a worker, in workerd through Miniflare, which gives the
// worker a folder as its assets and the binding `ASSETS` as Cloudflare
// does: an app whose routes come first or second, an asset that a route
// gives behind a hook, and the option `onNoRoute` that hands on to them.
//
// workerd is the runtime and not the platform: what Cloudflare's edge keeps
// of an asset, and what a deployed worker is billed for, is not seen here.
import { spawn, type ChildProcess } from "node:child_process";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

interface Worker {
	origin: string;
	stop(): Promise<void>;
}

async function start(options: {
	workerFirst: boolean;
	notFound?: "404-page";
}): Promise<Worker> {
	const child: ChildProcess = spawn(
		"node",
		[
			new URL("./runner.ts", import.meta.url).pathname,
			"assets-worker.ts",
			JSON.stringify({ directory: "./assets/", ...options }),
		],
		{ stdio: ["pipe", "pipe", "inherit"] },
	);

	const port = await new Promise<number>((resolve, reject) => {
		child.stdout!.once("data", (chunk: Buffer) => {
			const found = /port (\d+)/.exec(chunk.toString());
			if (found) resolve(Number(found[1]));
			else reject(new Error(`Unexpected output: ${chunk.toString()}`));
		});
		child.once("exit", (code) => {
			reject(new Error(`The server stopped with code ${code}`));
		});
	});

	return {
		origin: `http://127.0.0.1:${port}`,
		async stop() {
			if (child.exitCode !== null) return;
			const ended = new Promise((resolve) => child.once("exit", resolve));
			child.stdin!.end();
			await ended;
		},
	};
}

// What is the same whichever comes first.
function shared(worker: () => Worker): void {
	const get = (path: string, init?: RequestInit) =>
		fetch(worker().origin + path, { redirect: "manual", ...init });

	test("a route of the app answers", async () => {
		const response = await get("/api/hello");
		expect(await response.json()).toEqual({ hello: "world" });

		const posted = await get("/api/hello", { method: "POST" });
		expect(await posted.json()).toEqual({ posted: true });
	});

	test("an asset is served, with its type and a tag", async () => {
		const response = await get("/");
		expect(response.status).toBe(200);
		expect(response.headers.get("content-type")).toBe(
			"text/html; charset=utf-8",
		);
		expect(response.headers.get("etag")).toMatch(/^"[0-9a-f]+"$/);
		expect(await response.text()).toContain("The home page");
	});

	test("a copy that is still good gets a 304, and a HEAD no body", async () => {
		const first = await get("/about");
		await first.text();
		const again = await get("/about", {
			headers: { "if-none-match": first.headers.get("etag")! },
		});
		expect(again.status).toBe(304);

		const head = await get("/about", { method: "HEAD" });
		expect(head.status).toBe(200);
		expect(await head.text()).toBe("");
	});

	test("the assets redirect to the address without `.html`, and to a folder's slash", async () => {
		const page = await get("/about.html");
		expect([page.status, page.headers.get("location")]).toEqual([
			307,
			"/about",
		]);
		const folder = await get("/docs");
		expect([folder.status, folder.headers.get("location")]).toEqual([
			307,
			"/docs/",
		]);
	});

	test("a route gives an asset of its own choosing, and a copy of it that is still good gets a 304", async () => {
		const response = await get("/app/some/page?tab=2");
		expect(response.status).toBe(200);
		expect(await response.text()).toContain("The home page");

		const again = await get("/app/some/page?tab=2", {
			headers: { "if-none-match": response.headers.get("etag")! },
		});
		expect(again.status).toBe(304);
	});

	test("an asset that is named by its file, with the request, is the redirect of the assets", async () => {
		const response = await get("/by-file-name");
		expect([response.status, response.headers.get("location")]).toEqual([
			307,
			"/",
		]);
	});

	test("an asset that is named by an address alone is given whole, whatever the request has", async () => {
		const response = await get("/by-address-alone");
		expect(response.status).toBe(200);

		const again = await get("/by-address-alone", {
			headers: { "if-none-match": response.headers.get("etag")! },
		});
		expect(again.status).toBe(200);
		expect(await again.text()).toContain("The home page");
	});
}

describe("static assets that are looked at before the worker", () => {
	let worker: Worker;
	beforeAll(async () => {
		worker = await start({ workerFirst: false });
	}, 30_000);
	afterAll(() => worker.stop());

	shared(() => worker);

	test("an asset wins over a route with its path", async () => {
		const response = await fetch(`${worker.origin}/style.css`);
		expect(await response.text()).toContain("color: teal");
	});

	test("no hook runs for an asset that is there: a guard in the app does not guard it", async () => {
		const response = await fetch(`${worker.origin}/private/notes.txt`);
		expect(response.status).toBe(200);
		expect(response.headers.get("x-from")).toBeNull();
		expect(await response.text()).toBe("for members\n");
	});

	test("a form that is sent to the address of its page does not reach its route", async () => {
		const response = await fetch(`${worker.origin}/contact`, {
			method: "POST",
		});
		expect(response.status).toBe(405);
		expect(response.headers.get("allow")).toBeNull();
	});

	test("what neither has is answered by the assets, through `onNoRoute`", async () => {
		const response = await fetch(`${worker.origin}/nothing`);
		expect(response.status).toBe(404);
	});
});

describe("static assets behind a worker that runs first", () => {
	let worker: Worker;
	beforeAll(async () => {
		worker = await start({ workerFirst: true, notFound: "404-page" });
	}, 30_000);
	afterAll(() => worker.stop());

	shared(() => worker);

	test("a route wins over an asset with its path", async () => {
		const response = await fetch(`${worker.origin}/style.css`);
		expect(await response.text()).toBe("from the route");
	});

	test("a guard in the app guards the assets that its route gives", async () => {
		const response = await fetch(`${worker.origin}/private/notes.txt`);
		expect(response.status).toBe(401);
		expect(await response.text()).toBe("Who are you?");
	});

	const get = (path: string, init?: RequestInit) =>
		fetch(worker.origin + path, { redirect: "manual", ...init });

	test("a hook of the app changes the headers of an asset that a route gives", async () => {
		const response = await get("/private/notes.txt", {
			headers: { authorization: "yes" },
		});
		expect(response.status).toBe(200);
		expect(response.headers.get("x-from")).toBe("the route");
		expect(await response.text()).toBe("for members\n");
	});

	test("an asset that a route gives is told what the request asks for", async () => {
		const headers = { authorization: "yes" };
		const first = await get("/private/notes.txt", { headers });
		await first.text();
		const again = await get("/private/notes.txt", {
			headers: { ...headers, "if-none-match": first.headers.get("etag")! },
		});
		expect(again.status).toBe(304);
		expect(again.headers.get("x-from")).toBe("the route");
	});

	test("what no route takes is an asset, through `onNoRoute`", async () => {
		const response = await fetch(`${worker.origin}/docs/`);
		expect(response.status).toBe(200);
		expect(await response.text()).toContain("<title>Docs</title>");
	});

	test("what neither has gets the page of the assets for it", async () => {
		const response = await fetch(`${worker.origin}/nothing`);
		expect(response.status).toBe(404);
		expect(await response.text()).toContain("<title>Not here</title>");
	});

	test("a method that a path's routes do not have gets the app's 405, since the assets have nothing for it", async () => {
		const response = await fetch(`${worker.origin}/api/hello`, {
			method: "PUT",
		});
		expect(response.status).toBe(405);
		expect(response.headers.get("allow")).toBe("GET, HEAD, POST");
	});

	test("an asset at a path whose routes have other methods is served", async () => {
		// `GET /contact` is a page of the folder, and `POST /contact` a
		// route: the app would say 405 to the first.
		const page = await fetch(`${worker.origin}/contact`);
		expect(page.status).toBe(200);
		expect(await page.text()).toContain("<title>Contact</title>");

		const posted = await fetch(`${worker.origin}/contact`, {
			method: "POST",
		});
		expect(await posted.json()).toEqual({ sent: true });

		const other = await fetch(`${worker.origin}/contact`, {
			method: "DELETE",
		});
		expect(other.status).toBe(405);
		expect(other.headers.get("allow")).toBe("POST");
	});
});
