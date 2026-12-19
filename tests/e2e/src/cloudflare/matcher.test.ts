// A route matcher that was written when the program was built
// (`writeRouteMatcher()`), in workerd, the runtime of Cloudflare Workers,
// through Miniflare: there code may not be made from a string, so the
// generated matcher is one only as a module.
//
// The module is a file of this folder (`matcher.gen.ts`), as an app would
// have it. It is written again with `vitest -u`, which is what a change of
// the routes or of what Bartok generates asks for.
import { spawn, type ChildProcess } from "node:child_process";
import { compileRouteMatcher, writeRouteMatcher } from "bartokjs/compiler";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { app } from "./matcher-app.ts";
import written from "./matcher.gen.ts";

type Find = (method: string, path: string) => unknown;

let child: ChildProcess;
let origin: string;

beforeAll(async () => {
	child = spawn(
		"node",
		[new URL("./runner.ts", import.meta.url).pathname, "matcher-worker.ts"],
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
	origin = `http://127.0.0.1:${port}`;
}, 30_000);

afterAll(async () => {
	if (child.exitCode !== null) return;
	const ended = new Promise((resolve) => child.once("exit", resolve));
	child.stdin!.end();
	await ended;
});

describe("a route matcher that was written when the program was built", () => {
	test("is the file that is here", async () => {
		await expect(writeRouteMatcher(app)).toMatchFileSnapshot(
			"./matcher.gen.ts",
		);
	});

	test("finds the routes in a worker, where no code is made from a string", async () => {
		const ask = async (path: string, method = "GET") => {
			const response = await fetch(origin + path, { method });
			return [response.status, await response.text()];
		};

		expect(await ask("/code-from-strings")).toEqual([200, "false"]);
		expect(await ask("/")).toEqual([200, "home"]);
		expect(await ask("/users/7")).toEqual([200, `{"user":"7"}`]);
		expect(await ask("/users/a%20b/")).toEqual([200, `{"user":"a b"}`]);
		expect(await ask("/users", "POST")).toEqual([201, `{"made":true}`]);
		expect(await ask("/files/a/b.json")).toEqual([200, `{"file":"/a/b"}`]);
		expect((await ask("/nowhere"))[0]).toBe(404);
		expect((await ask("/users/%ff"))[0]).toBe(400);

		const refused = await fetch(origin + "/users", { method: "DELETE" });
		expect(refused.status).toBe(405);
		expect(refused.headers.get("allow")).toBe("POST");
	});

	test("finds what the matcher made from a string finds, on Node", () => {
		let finds: [written: Find, compiled: Find] | undefined;
		app.createHandler({
			compileMatcher: (made) => {
				const find = written(made);
				finds = [find, compileRouteMatcher(made)];
				return find;
			},
		});

		for (const [method, path] of [
			["GET", "/"],
			["GET", "/users/7"],
			["POST", "/users"],
			["DELETE", "/users"],
			["GET", "/files/a/b.json"],
			["GET", "/files.json"],
			["GET", "/users/%ff"],
			["GET", "/nowhere"],
		] as const) {
			expect(finds![0](method, path), `${method} ${path}`).toEqual(
				finds![1](method, path),
			);
		}
	});
});
