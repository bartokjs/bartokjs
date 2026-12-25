// Asks a project of this folder, where it runs, for what its page says:
//
//     node tests/e2e/as-written/check.ts <platform> <address>
//
// It uses `fetch` and a `WebSocket` alone, prints a line for each check and
// nothing of what an answer has of the one who asks.
import assert from "node:assert/strict";

const [platform = "", address = ""] = process.argv.slice(2);
const base = address.replace(/\/$/, "");

type Check = () => Promise<void>;

const get = (path: string, init?: RequestInit) => fetch(base + path, init);

const sleep = (ms: number) =>
	new Promise<void>((resolve) => setTimeout(resolve, ms));

// Whether what is asked runs on this machine, with nothing of a platform
// in front of it.
const onThisMachine = /^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(base);

// The cookies that a response sets, as the next request has them.
const cookiesOf = (response: Response) =>
	response.headers
		.getSetCookie()
		.map((line) => line.split(";")[0])
		.join("; ");

// A path that counts the visits of a session: twice with the cookie, and
// once without.
async function visits(path: string): Promise<void> {
	const first = await get(path);
	assert.equal(await first.text(), "Visit 1");
	const cookie = cookiesOf(first);
	assert.notEqual(cookie, "", "no cookie was set");

	const second = await get(path, { headers: { cookie } });
	assert.equal(await second.text(), "Visit 2");

	const other = await get(path);
	assert.equal(await other.text(), "Visit 1");
}

// A path that is cached: the same answer twice.
async function cached(path: string): Promise<void> {
	const first = (await (await get(path)).json()) as { at: number };
	await sleep(300);
	const second = (await (await get(path)).json()) as { at: number };
	assert.equal(second.at, first.at, "the second answer was made again");
}

// The file of `public`, from the platform itself.
async function file(): Promise<void> {
	const response = await get("/hello.txt");
	assert.equal(response.status, 200);
	assert.match(await response.text(), /^A file of the site/);
}

// What a request says of itself: `/request` of each project. `trusting`
// is for an app that trusts one proxy for the address: on one's own machine
// nothing stands in front of it, and the one that it trusts is whoever asks.
async function request(
	adapter: string,
	path = "/request",
	trusting = false,
): Promise<void> {
	const response = await get(path + "?a=1", {
		headers: {
			"x-forwarded-proto": "http",
			"x-forwarded-host": "forged.example",
			"x-forwarded-for": "192.0.2.1",
		},
	});
	const body = (await response.json()) as {
		scheme: string;
		url: string | null;
		hasAddress: boolean;
		forged: boolean;
		adapter: string;
	};
	const local = onThisMachine;

	assert.equal(body.adapter, adapter);
	assert.equal(body.hasAddress, true, "the request has no address");
	if (!(local && trusting)) {
		assert.notEqual(body.forged, true, "the address is the forged one");
	}
	if (!local) {
		assert.equal(body.scheme, "https");
		assert.equal(body.url, base + path + "?a=1");
	}
}

// A socket that is open, and what it is sent, in turn.
async function socket(path: string): Promise<{
	next(): Promise<string>;
	send(text: string): void;
	close(): void;
}> {
	const ws = new WebSocket(base.replace(/^http/, "ws") + path);
	const got: string[] = [];
	let wake: (() => void) | undefined;
	ws.addEventListener("message", (event) => {
		got.push(String(event.data));
		wake?.();
	});

	await new Promise<void>((resolve, reject) => {
		ws.addEventListener("open", () => resolve());
		ws.addEventListener("error", () =>
			reject(new Error(`No WebSocket opened at ${path}`)),
		);
	});

	return {
		async next() {
			const until = Date.now() + 10_000;
			while (got.length === 0) {
				if (Date.now() > until) throw new Error("No message in 10 s");
				await Promise.race([
					new Promise<void>((resolve) => (wake = resolve)),
					sleep(1000),
				]);
			}
			return got.shift()!;
		},
		send: (text) => ws.send(text),
		close: () => ws.close(),
	};
}

// Something that is true after a while: asked until it is, for 20 s.
async function eventually(check: () => Promise<void>): Promise<void> {
	const until = Date.now() + 20_000;
	for (;;) {
		try {
			await check();
			return;
		} catch (error) {
			if (Date.now() > until) throw error;
			await sleep(500);
		}
	}
}

const run = `${Date.now()}`;

const hello = (path: string, words: string) => async () => {
	const response = await get(path);
	assert.equal(response.status, 200);
	assert.equal(await response.text(), words);
};

// Work behind a response, kept in the memory of the instance that did it:
// another instance that answers knows nothing of it, so this asks for a
// while. `held` is whether the response is to wait for the work.
const after = (held: boolean) => async () => {
	const before = Date.now();
	const answer = await get(`/after/${run}`, { method: "POST" });
	assert.equal(await answer.text(), "Answered");
	const took = Date.now() - before;
	process.stdout.write(`    (answered in ${took} ms; the work takes 500)\n`);
	if (held) assert.ok(took >= 500, "the response did not wait for the work");

	await sleep(held ? 0 : 1000);
	await eventually(async () => {
		const note = await get(`/notes/${run}`);
		assert.deepEqual(await note.json(), {
			note: "written behind the response",
		});
	});
};

// A body of three pieces, half a second apart: when its first piece and
// its end are there.
async function slow(): Promise<{ first: number; last: number }> {
	const before = Date.now();
	const response = await get("/slow");
	const reader = response.body!.getReader();
	const decoder = new TextDecoder();
	let first = -1;
	let body = "";
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		if (first === -1) first = Date.now() - before;
		body += decoder.decode(value, { stream: true });
	}
	assert.equal(body, "one two three");
	return { first, last: Date.now() - before };
}

const requestIdOfLambda = async () => {
	const id = await (await get("/id")).text();
	assert.match(id, /^[0-9a-f]{8}-[0-9a-f-]{27}$/);
	const other = await (await get("/id")).text();
	assert.notEqual(other, id);
};

const platforms: Record<string, Record<string, Check>> = {
	cloudflare: {
		"a session in KV": () => visits("/"),
		"a session in a signed cookie, with a secret of the worker": () =>
			visits("/signed/"),
		"a response cached in Cloudflare's cache": () => cached("/prices"),
		"a response cached in KV": () => cached("/rates"),
		"a binding": async () => {
			const put = await get(`/notes/${run}`, { method: "PUT", body: "a note" });
			assert.equal(put.status, 200);
			await eventually(async () => {
				const answer = await get(`/notes/${run}`);
				assert.deepEqual(await answer.json(), { note: "a note" });
			});
		},
		"work behind a response": async () => {
			const before = Date.now();
			const answer = await get(`/after/${run}-after`, { method: "POST" });
			assert.equal(await answer.text(), "Answered");
			const took = Date.now() - before;
			await eventually(async () => {
				const note = await get(`/notes/${run}-after`);
				assert.deepEqual(await note.json(), {
					note: "written behind the response",
				});
			});
			process.stdout.write(
				`    (answered in ${took} ms; the work takes 500)\n`,
			);
		},
		"a file of the site": file,
		"the scheme, the URL and the address of a request": () =>
			request("cloudflare"),
		"the ID of a request is Cloudflare's": async () => {
			const answer = await get("/id");
			const id = await answer.text();
			const ray = answer.headers.get("cf-ray");
			// Not there in workerd on one's own machine. A response's has the
			// data center after the ID, which a request's has not.
			if (ray !== null) assert.equal(id, ray.split("-")[0]);
			else assert.match(id, /^[0-9a-f-]{36}$/);
		},
		"a WebSocket of the worker": async () => {
			const ws = await socket("/echo");
			assert.equal(await ws.next(), "welcome");
			ws.send("ping");
			assert.equal(await ws.next(), "ping");
			ws.close();
		},
		"a hub in a Durable Object": async () => {
			const ada = await socket("/chat?name=ada");
			assert.equal(await ada.next(), "hello ada");
			const bob = await socket("/chat?name=bob");
			assert.equal(await bob.next(), "hello bob");

			ada.send("hi");
			assert.equal(await bob.next(), "ada: hi");
			ada.close();
			bob.close();
		},
	},
	vercel: {
		"the function that Vercel built": hello("/", "Hello from Vercel"),
		"the scheme, the URL and the address of a request": () => request("fetch"),
		"a file of the site": file,
		"work behind a response": after(false),
	},
	netlify: {
		"the function that Netlify bundled, behind the edge function": hello(
			"/",
			"Hello from a function of Netlify",
		),
		"the scheme, the URL and the address of a request": () => request("fetch"),
		"a file of the site": file,
		"work behind a response": after(false),
		"the edge function that Netlify bundled": hello(
			"/edge",
			"Hello from an edge function of Netlify",
		),
		"the scheme, the URL and the address of a request at the edge": () =>
			request("fetch", "/edge/request"),
		"a path that neither has gets the function's 404": async () => {
			const response = await get("/nothing/here");
			assert.equal(response.status, 404);
		},
	},
	aws: {
		"the function": hello("/", "Hello from AWS Lambda"),
		"the scheme, the URL and the address of a request": () =>
			request("aws-lambda"),
		"a file that was deployed with the function": file,
		"the ID of a request is Lambda's": requestIdOfLambda,
		"a response waits for the work behind it": after(true),
		"a body that comes over time arrives whole": async () => {
			const { first, last } = await slow();
			process.stdout.write(
				`    (first piece at ${first} ms, end at ${last})\n`,
			);
			assert.ok(last - first < 400, "the body arrived in pieces");
		},
	},
	"aws-http-api": {
		"the function": hello("/", "Hello from AWS Lambda"),
		"the scheme, the URL and the address of a request": () =>
			request("aws-lambda"),
		"a file that was deployed with the function": file,
		"the ID of a request is Lambda's": requestIdOfLambda,
	},
	"aws-streaming": {
		"the function": hello("/", "Hello from AWS Lambda"),
		"the scheme, the URL and the address of a request": () =>
			request("aws-lambda"),
		"the ID of a request is Lambda's": requestIdOfLambda,
		"a response does not wait for the work behind it": after(false),
		"a body that comes over time arrives in pieces": async () => {
			const { first, last } = await slow();
			process.stdout.write(
				`    (first piece at ${first} ms, end at ${last})\n`,
			);
			assert.ok(last - first > 700, "the body arrived at once");
		},
	},
	"google-cloud-run": {
		"the function": hello("/", "Hello from Cloud Run"),
		"the scheme, the URL and the address of a request": () =>
			request("node-http", "/request", true),
		"a file that was deployed with the function": file,
		"a body that the framework read, by the app's parser": async () => {
			const response = await get("/echo", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: '{"a":[1,2]}',
			});
			assert.deepEqual(await response.json(), { got: { a: [1, 2] } });
		},
		"a body over the parser's limit is the app's 413": async () => {
			const response = await get("/echo", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify(["x".repeat(100)]),
			});
			assert.equal(response.status, 413);
		},
		"JSON that is a string is the framework's 400, and no answer of the app":
			async () => {
				const response = await get("/echo", {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: '"a string"',
				});
				assert.equal(response.status, 400);
				assert.match(response.headers.get("content-type") ?? "", /^text\/html/);
			},
		"work behind a response": after(false),
	},
	"azure-functions": {
		"the function": hello("/", "Hello from Azure Functions"),
		"the scheme, the URL and the address of a request": () =>
			request("azure-functions", "/request/a", true),
		"a request has no signal": async () => {
			const response = await get("/request/a");
			const body = (await response.json()) as { signal: boolean };
			assert.equal(body.signal, false, "the request has a signal");
		},
		"a file that was deployed with the function": file,
		"one cookie stays the header that it is": async () => {
			const response = await get("/cookies/1");
			assert.deepEqual(response.headers.getSetCookie(), [
				"plain=a+b; Path=/; Secure; SameSite=None; Partitioned",
			]);
		},
		"several cookies all arrive, written by Azure": async () => {
			const response = await get("/cookies/3");
			const cookies = response.headers
				.getSetCookie()
				.map((cookie) => cookie.toLowerCase().split("; ").sort().join("; "));
			// A value that was not encoded is, one that was is as it was, and
			// what Azure has no attribute for is gone.
			assert.deepEqual(cookies, [
				"path=/; plain=a%2bb; samesite=none; secure",
				"encoded=a%20b; httponly; max-age=60; path=/",
				"bare=1",
			]);
		},
		"a body that comes over time arrives in pieces": async () => {
			const { first, last } = await slow();
			process.stdout.write(
				`    (first piece at ${first} ms, end at ${last})\n`,
			);
			assert.ok(last - first > 700, "the body arrived at once");
		},
		"a request's body in chunks arrives": async () => {
			const response = await get("/echo", {
				method: "POST",
				headers: { "content-type": "text/plain" },
				body: new ReadableStream<Uint8Array>({
					start(controller) {
						controller.enqueue(new TextEncoder().encode("in "));
						controller.enqueue(new TextEncoder().encode("chunks"));
						controller.close();
					},
				}),
				duplex: "half",
			} as RequestInit);
			assert.equal(await response.text(), "in chunks");
		},
		"an encoded slash in a path does not arrive as it was sent": async () => {
			const response = await get("/request/a%2Fb");
			const { path } = (await response.json()) as { path: string };
			// Azure's front end makes a slash of it. The Core Tools have no
			// front end, and the host there encodes it again.
			assert.equal(path, onThisMachine ? "/request/a%252Fb" : "/request/a/b");
		},
		"a preflight is answered by Azure, and by the app on this machine":
			async () => {
				const response = await get("/no-such-path", {
					method: "OPTIONS",
					headers: {
						origin: "https://app.example.com",
						"access-control-request-method": "PUT",
					},
				});
				await response.arrayBuffer();
				// The app's own answer is a 405: only its files are there.
				assert.equal(response.status, onThisMachine ? 405 : 204);
			},
		"a response has no length, and the response to a HEAD has": async () => {
			const got = await get("/", {
				headers: { "accept-encoding": "identity" },
			});
			assert.equal(got.headers.get("content-length"), null);
			await got.text();
			const head = await get("/", {
				method: "HEAD",
				headers: { "accept-encoding": "identity" },
			});
			assert.equal(head.headers.get("content-length"), "26");
		},
		"a body that fails after it began ends there": async () => {
			const response = await get("/broken");
			assert.equal(response.status, 200);
			assert.equal(await response.text(), "the first piece");
		},
		"the host answers under /admin itself": async () => {
			const response = await get("/admin/anything");
			assert.notEqual(response.status, 200);
			assert.notEqual(response.headers.get("content-type"), "application/json");
		},
		"work behind a response": after(false),
	},
	fastly: {
		"a session in a signed cookie": () => visits("/"),
		"the scheme, the URL and the address of a request": () => request("fastly"),
		"a signal, with the polyfill": async () => {
			const response = await get("/signal");
			assert.deepEqual(await response.json(), { aborted: false });
		},
	},
};

const checks = platforms[platform];
if (!checks || !/^https?:\/\//.test(base)) {
	process.stderr.write(
		`Usage: node check.ts <${Object.keys(platforms).join("|")}> <address>\n`,
	);
	process.exit(2);
}

let failed = 0;
for (const [name, check] of Object.entries(checks)) {
	try {
		await check();
		process.stdout.write(`ok      ${name}\n`);
	} catch (error) {
		failed++;
		const message = error instanceof Error ? error.message : String(error);
		process.stdout.write(`FAILED  ${name}\n    ${message.split("\n")[0]}\n`);
	}
}

process.stdout.write(
	failed === 0 ? "\nAll as the page says.\n" : `\n${failed} failed.\n`,
);
process.exit(failed === 0 ? 0 : 1);
