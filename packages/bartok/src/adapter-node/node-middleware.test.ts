import { createServer, type Server } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { NO_MATCH } from "../composer.ts";
import { bartok, compose } from "../http.ts";
import { empty, json, text } from "../response.ts";
import { createNodeMiddleware } from "./node-listener.ts";

// What went wrong, as the middleware reported it.
const reported: unknown[] = [];
// How `next` was called, one entry for each call.
const handedOn: unknown[][] = [];

const app = bartok()
	.get("/", () => text("Hi"))
	.get("/late", async () => {
		await new Promise((resolve) => setTimeout(resolve, 5));
		return text("late");
	})
	.get("/notes/{id}", (ctx) =>
		ctx.params.id === "1"
			? json({ id: 1 })
			: json({ error: "no such note" }, { status: 404 }),
	)
	.get("/gone", () => empty({ status: 404 }))
	.get("/throws", () => {
		throw new Error("on purpose");
	})
	.get("/bad-header", () => {
		const response = text("never sent");
		response.headers.set("x-bad", "line\nbreak");
		return response;
	})
	.get("/declines", () => NO_MATCH)
	.get("/declines-late", () => Promise.resolve(NO_MATCH))
	.use(
		"/answered",
		bartok().onNoRoute((miss) =>
			json({ status: miss.status }, { status: miss.status }),
		),
	)
	.use(
		"/left",
		bartok()
			.afterHandler((response) => {
				response.headers.set("x-hook", "ran");
			})
			.onNoRoute(() => {}),
	)
	.use(
		"/replaced",
		bartok()
			.afterHandler(() => text("replaced", { status: 404 }))
			.onNoRoute(() => {}),
	);

const middleware = createNodeMiddleware(app.createHandler(), {
	onUnhandledError: (error) => reported.push(error),
});

let server: Server;
let origin: string;
// What `next` does, for the test that wants another.
let next: ((...args: unknown[]) => void) | undefined;

beforeAll(async () => {
	server = createServer((req, res) => {
		middleware(req, res, (...args) => {
			handedOn.push(args);
			if (next) {
				next(...args);
				return;
			}

			// What comes after the middleware, which sees what it left.
			const chunks: Buffer[] = [];
			req.on("data", (chunk: Buffer) => chunks.push(chunk));
			req.on("end", () => {
				const headers = res.getHeaderNames();
				res.setHeader("content-type", "application/json");
				res.end(
					JSON.stringify({
						by: "next",
						status: res.statusCode,
						headers,
						body: Buffer.concat(chunks).toString(),
					}),
				);
			});
		});
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
	server.close();
});

async function send(
	path: string,
	init?: RequestInit,
): Promise<{ status: number; body: string; headers: Headers; next: number }> {
	handedOn.length = 0;
	reported.length = 0;
	const response = await fetch(origin + path, init);
	return {
		status: response.status,
		body: await response.text(),
		headers: response.headers,
		next: handedOn.length,
	};
}

const untouched = { by: "next", status: 200, headers: [], body: "" };

describe("the middleware for Express and Connect", () => {
	test("sends what a route answers", async () => {
		expect(await send("/")).toMatchObject({ status: 200, body: "Hi", next: 0 });
		expect(await send("/late")).toMatchObject({
			status: 200,
			body: "late",
			next: 0,
		});
	});

	test("hands on a request whose path no route has, and leaves the response as it was", async () => {
		const answer = await send("/nothing");

		expect(answer.next).toBe(1);
		expect(handedOn[0]).toEqual([]);
		expect(JSON.parse(answer.body)).toEqual(untouched);
	});

	test("hands on a request whose method its path does not have", async () => {
		const answer = await send("/", { method: "DELETE" });

		expect(answer.next).toBe(1);
		expect(answer.headers.has("allow")).toBe(false);
		expect(JSON.parse(answer.body)).toEqual(untouched);
	});

	test("hands on a request with a parameter that cannot be decoded", async () => {
		const answer = await send("/notes/%ff");

		expect(answer.next).toBe(1);
		expect(JSON.parse(answer.body)).toEqual(untouched);
	});

	test("hands on with the body unread", async () => {
		const answer = await send("/nothing", { method: "POST", body: "kept" });

		expect(answer.next).toBe(1);
		expect(JSON.parse(answer.body)).toMatchObject({ body: "kept" });
	});

	test("sends a 404 that a route answers, with a body or without", async () => {
		expect(await send("/notes/2")).toMatchObject({
			status: 404,
			body: '{"error":"no such note"}',
			next: 0,
		});
		expect(await send("/gone")).toMatchObject({
			status: 404,
			body: "",
			next: 0,
		});
	});

	test("hands on a request that every route declined", async () => {
		expect((await send("/declines")).next).toBe(1);
		expect((await send("/declines-late")).next).toBe(1);
	});

	test("sends what `onNoRoute` answers", async () => {
		expect(await send("/answered/nothing")).toMatchObject({
			status: 404,
			body: '{"status":404}',
			next: 0,
		});
	});

	test("hands on what `onNoRoute` leaves, and nothing of what the hooks did to the answer", async () => {
		const answer = await send("/left/nothing");

		expect(answer.next).toBe(1);
		expect(JSON.parse(answer.body)).toEqual(untouched);
	});

	test("sends what a hook answers in place of the plain answer", async () => {
		expect(await send("/replaced/nothing")).toMatchObject({
			status: 404,
			body: "replaced",
			next: 0,
		});
	});

	test("an error is answered by the app, and does not go to `next`", async () => {
		const answer = await send("/throws");

		expect(answer).toMatchObject({ status: 500, next: 0 });
		expect(reported).toHaveLength(1);
		expect((reported[0] as Error).message).toBe("on purpose");
	});

	test("a response that cannot be written is a bare 500, and does not go to `next`", async () => {
		const answer = await send("/bad-header");

		expect(answer).toMatchObject({ status: 500, body: "", next: 0 });
		expect(reported).toHaveLength(1);
	});

	test("a `next` that throws is a bare 500, after a wait too", async () => {
		next = () => {
			throw new Error("from next");
		};

		try {
			for (const path of ["/nothing", "/declines-late"]) {
				const answer = await send(path);
				expect(answer).toMatchObject({ status: 500, body: "", next: 1 });
				expect((reported[0] as Error).message).toBe("from next");
			}
		} finally {
			next = undefined;
		}
	});

	test("a request that cannot be made is refused, and is not handed on", async () => {
		handedOn.length = 0;
		const { port } = server.address() as AddressInfo;

		const answer = await new Promise<string>((resolve, reject) => {
			let received = "";
			const socket = connect(port, "127.0.0.1", () => {
				socket.write(
					"GET http://other.example/ HTTP/1.1\r\nHost: here.example\r\nConnection: close\r\n\r\n",
				);
			});
			socket.on("data", (chunk: Buffer) => (received += chunk.toString()));
			socket.on("end", () => resolve(received));
			socket.on("error", reject);
		});

		expect(answer).toMatch(/^HTTP\/1\.1 400 /);
		expect(handedOn).toEqual([]);
	});

	test("a chain that is no app hands nothing on", async () => {
		const calls: unknown[] = [];
		const lone = createNodeMiddleware(
			compose().createHandler(() => empty({ status: 404 })),
		);
		const other = createServer((req, res) =>
			lone(req, res, () => calls.push(1)),
		);
		await new Promise<void>((resolve) => other.listen(0, "127.0.0.1", resolve));

		try {
			const { port } = other.address() as AddressInfo;
			const response = await fetch(`http://127.0.0.1:${port}/`);
			expect(response.status).toBe(404);
			expect(calls).toEqual([]);
		} finally {
			other.close();
		}
	});
});

describe("the listener", () => {
	test("answers what the middleware hands on, by itself", async () => {
		const { createNodeListener } = await import("./node-listener.ts");
		const other = createServer(createNodeListener(app.createHandler()));
		await new Promise<void>((resolve) => other.listen(0, "127.0.0.1", resolve));

		try {
			const { port } = other.address() as AddressInfo;
			const missing = await fetch(`http://127.0.0.1:${port}/nothing`);
			expect(missing.status).toBe(404);
			const wrong = await fetch(`http://127.0.0.1:${port}/`, {
				method: "DELETE",
			});
			expect(wrong.status).toBe(405);
			expect(wrong.headers.get("allow")).toBe("GET, HEAD");
		} finally {
			other.close();
		}
	});
});
