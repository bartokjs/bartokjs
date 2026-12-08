// `serve()` is tested on each runtime that is on the PATH: a fixture is run
// with it, which either checks the server from inside the runtime or starts
// one for these tests to talk to and to send signals to. Vitest itself runs
// on Node here.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { connect as connectHttp2 } from "node:http2";
import { Agent as HttpsAgent, get as httpsGet } from "node:https";
import { connect as connectTcp, type Socket } from "node:net";
import { connect as connectTls } from "node:tls";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { forwardingOf, portOf } from "./abstract-server.ts";
import { CHECKS, type FixtureOptions } from "./fixture-main.ts";
import { hasRuntime } from "./fixture-runtime.ts";

const here = import.meta.dirname;

const runtimes = [
	{ runtime: "node", command: "node", args: [join(here, "fixture-node.ts")] },
	{ runtime: "bun", command: "bun", args: [join(here, "fixture-bun.ts")] },
	{
		runtime: "deno",
		command: "deno",
		args: ["run", "-A", join(here, "fixture-deno.ts")],
	},
];

// A key and a certificate for the servers with TLS, if `openssl` is there
// to make them.
const tlsDir = mkdtempSync(join(tmpdir(), "bartok-serve-"));
const keyFile = join(tlsDir, "key.pem");
const certFile = join(tlsDir, "cert.pem");
const hasTls =
	spawnSync(
		"openssl",
		[
			..."req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=localhost".split(
				" ",
			),
			"-keyout",
			keyFile,
			"-out",
			certFile,
		],
		{ stdio: "ignore" },
	).status === 0;

if (!hasTls && process.env.CI === "true") {
	throw new Error(
		"openssl is not there to make a certificate with, and in CI the tests with TLS are not skipped",
	);
}

afterAll(() => {
	rmSync(tlsDir, { recursive: true });
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe.each(runtimes)("serve() on $runtime", ({ runtime, command, args }) => {
	const found = hasRuntime(command);

	describe.skipIf(!found)("from inside the runtime", () => {
		const results = new Map<string, string | undefined>();

		beforeAll(() => {
			const run = spawnSync(command, [...args, "checks"], {
				encoding: "utf8",
				env: { ...process.env, NO_COLOR: "1" },
			});
			for (const line of run.stdout.split("\n")) {
				if (!line.startsWith("{")) continue;
				const result = JSON.parse(line) as { name: string; error?: string };
				results.set(result.name, result.error ?? "");
			}
			if (results.size !== CHECKS.length) {
				throw new Error(`The checks did not finish:\n${run.stderr}`);
			}
		}, 60_000);

		test.each(CHECKS)("%s", (name) => {
			expect(results.get(name)).toBe("");
		});
	});

	describe.skipIf(!found)("as a process", () => {
		let child: ChildProcess | undefined;
		let output = "";

		afterEach(() => {
			child?.kill("SIGKILL");
			child = undefined;
		});

		// Starts a server and gives its origin, which is read from the line
		// that the server logs.
		async function start(options: FixtureOptions): Promise<string> {
			output = "";
			const started = spawn(
				command,
				[...args, "serve", JSON.stringify(options)],
				{
					stdio: ["ignore", "pipe", "inherit"],
					// The environment does not decide what `gracefulShutdown`
					// is: it is on by default in CI and in a test as well.
					env: { ...process.env, CI: "true", TEST: "1" },
				},
			);
			child = started;

			return new Promise<string>((resolve, reject) => {
				started.stdout.on("data", (chunk: Buffer) => {
					output += chunk.toString();
					const line = /^Listening on (\S+)$/m.exec(output);
					if (line) resolve(line[1]!);
				});
				started.once("exit", (code) => {
					reject(new Error(`The server stopped with code ${code}: ${output}`));
				});
			});
		}

		// The code that the process ends with, or what it ended by.
		function ended(): Promise<number | string | null> {
			const running = child!;
			return new Promise((resolve) => {
				if (running.exitCode !== null) resolve(running.exitCode);
				else running.once("exit", (code, signal) => resolve(code ?? signal));
			});
		}

		// The process must end by itself, and soon.
		async function endsWithin(ms: number): Promise<number | string | null> {
			return Promise.race([
				ended(),
				sleep(ms).then(() => `still running after ${ms} ms`),
			]);
		}

		// A program that only says `serve(app)` must not end as if all
		// were well.
		test("a port that is taken is reported, and fails the process, when nothing read ready", () => {
			const run = spawnSync(command, [...args, "taken", "unread"], {
				encoding: "utf8",
				env: { ...process.env, NO_COLOR: "1" },
			});

			expect(run.stderr).toMatch(/EADDRINUSE|AddrInUse|in use/i);
			expect(run.status).toBe(1);
		});

		test("a port that is taken is left to a program that read ready", () => {
			const run = spawnSync(command, [...args, "taken", "read"], {
				encoding: "utf8",
				env: { ...process.env, NO_COLOR: "1" },
			});

			expect(run.stdout).toBe("ready rejected\n");
			expect(run.stderr).toBe("");
			expect(run.status).toBe(0);
		});

		test("logs where it listens, and reads the port from there", async () => {
			const origin = await start({ gracefulShutdown: false });

			expect(origin).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
			const response = await fetch(`${origin}/info`);
			expect(await response.json()).toMatchObject({ scheme: "http" });
		});

		test("a signal lets a request in flight finish, and ends the process", async () => {
			const origin = await start({ gracefulShutdown: 5000 });

			const answer = fetch(`${origin}/slow`).then((r) => r.text());
			await sleep(100);
			child!.kill("SIGTERM");

			expect(await answer).toBe("late");
			expect(await endsWithin(2000)).toBe(0);
			expect(output).toContain(
				"Shutting down in 5 seconds... Press Ctrl+C again to force.",
			);
			expect(output).toContain("Server closed.");
		});

		test("a signal ends the process when every server has closed, not the first", async () => {
			const origin = await start({ gracefulShutdown: 5000, idle: true });

			// The other server has nothing to wait for, and is closed at once.
			const answer = fetch(`${origin}/slow`).then(
				(r) => r.text(),
				() => "cut off",
			);
			await sleep(100);
			child!.kill("SIGTERM");

			expect(await answer).toBe("late");
			expect(await endsWithin(2000)).toBe(0);
		});

		test("a connection that is kept alive does not keep the server", async () => {
			const origin = await start({ gracefulShutdown: 5000 });

			// `fetch` keeps the connection for the next request.
			await (await fetch(`${origin}/info`)).text();
			child!.kill("SIGTERM");

			expect(await endsWithin(2000)).toBe(0);
		});

		test("a second signal does not wait", async () => {
			const origin = await start({ gracefulShutdown: 5000 });

			const answer = fetch(`${origin}/hang`).then(
				() => "answered",
				() => "cut off",
			);
			await sleep(100);
			child!.kill("SIGINT");
			await sleep(300);
			expect(child!.exitCode).toBe(null);
			child!.kill("SIGINT");

			expect(await endsWithin(2000)).toBe(0);
			expect(await answer).toBe("cut off");
		});

		test("the time that is given runs out", async () => {
			const origin = await start({ gracefulShutdown: 300 });

			const answer = fetch(`${origin}/hang`).then(
				() => "answered",
				() => "cut off",
			);
			await sleep(100);
			child!.kill("SIGTERM");

			expect(await endsWithin(2000)).toBe(0);
			expect(await answer).toBe("cut off");
		});

		test("without gracefulShutdown a signal ends the process as it would", async () => {
			await start({ gracefulShutdown: false });
			child!.kill("SIGTERM");

			expect(await endsWithin(2000)).not.toBe(0);
			expect(output).not.toContain("Shutting down");
		});

		test("is quiet with silent", async () => {
			output = "";
			const started = spawn(
				command,
				[
					...args,
					"serve",
					JSON.stringify({ silent: true, gracefulShutdown: 5000 }),
				],
				{
					stdio: ["ignore", "pipe", "inherit"],
					env: { ...process.env, CI: "true", TEST: "1" },
				},
			);
			child = started;
			started.stdout.on(
				"data",
				(chunk: Buffer) => (output += chunk.toString()),
			);
			await sleep(runtime === "node" ? 300 : 600);
			started.kill("SIGTERM");

			expect(await endsWithin(2000)).toBe(0);
			expect(output).toBe("");
		});

		// One request over HTTP/1.1 with TLS, to a certificate that nobody
		// signed.
		function getSecure(url: string): Promise<string> {
			return new Promise((resolve, reject) => {
				httpsGet(url, { rejectUnauthorized: false, agent: false }, (res) => {
					let body = "";
					res.on("data", (chunk: Buffer) => (body += chunk.toString()));
					res.on("end", () => resolve(body));
				}).on("error", reject);
			});
		}

		// One request over HTTP/2. The session is left open if asked.
		function getHttp2(
			origin: string,
			path: string,
			keep = false,
		): Promise<string> {
			return new Promise((resolve, reject) => {
				const session = connectHttp2(origin, { rejectUnauthorized: false });
				session.on("error", reject);
				const stream = session.request({ ":path": path });
				let body = "";
				stream.on("data", (chunk: Buffer) => (body += chunk.toString()));
				stream.on("end", () => {
					if (!keep) session.close();
					resolve(body);
				});
				stream.on("error", reject);
				stream.end();
			});
		}

		const tls = { keyFile, certFile };

		test.skipIf(!hasTls)(
			"with tls it is an HTTPS server, and says so",
			async () => {
				const origin = await start({ tls, gracefulShutdown: false });

				expect(origin).toMatch(/^https:/);
				expect(JSON.parse(await getSecure(`${origin}/info`))).toMatchObject({
					scheme: "https",
				});
			},
		);

		// What a browser opens ahead of time: a connection, with its
		// handshake where there is one, and no request on it. Node closes
		// these itself from 26.4 on, so it is on Node 22 and 24 that these
		// say something about the option.
		describe.skipIf(runtime !== "node")("dropPreRequestSockets", () => {
			function connected(origin: string): Promise<Socket> {
				const { protocol, hostname, port } = new URL(origin);
				return new Promise((resolve, reject) => {
					const socket: Socket =
						protocol === "https:"
							? connectTls(
									{
										host: hostname,
										port: Number(port),
										rejectUnauthorized: false,
									},
									() => resolve(socket),
								)
							: connectTcp(Number(port), hostname, () => resolve(socket));
					socket.once("error", reject);
				});
			}

			const kinds = [
				{ name: "without tls", options: {} },
				{ name: "with tls", options: { tls } },
				{ name: "with tls and http2", options: { tls, http2: true } },
			];

			test.skipIf(!hasTls).each(kinds)(
				"a connection that sent no request does not keep the server ($name)",
				async ({ options }) => {
					const origin = await start({
						...options,
						dropPreRequestSockets: true,
						gracefulShutdown: 5000,
					});
					const socket = await connected(origin);
					socket.on("error", () => {});
					await sleep(100);
					child!.kill("SIGTERM");

					expect(await endsWithin(2000)).toBe(0);
					socket.destroy();
				},
			);

			test.skipIf(!hasTls).each(kinds)(
				"a connection with half a request on it is left to send the rest ($name)",
				async ({ options }) => {
					const origin = await start({
						...options,
						dropPreRequestSockets: true,
						gracefulShutdown: 5000,
					});
					const socket = await connected(origin);
					let answer = "";
					socket.on("data", (chunk) => (answer += String(chunk)));
					socket.on("error", () => {});
					socket.write("GET /info HTTP/1.1\r\nHost: x\r\n");
					await sleep(100);
					child!.kill("SIGTERM");
					await sleep(300);
					socket.write("Connection: close\r\n\r\n");

					expect(await endsWithin(2000)).toBe(0);
					expect(answer).toMatch(/^HTTP\/1\.1 200 OK\r\n/);
					socket.destroy();
				},
			);
		});

		test.skipIf(!hasTls || runtime === "bun")(
			"HTTP/2 with tls, and HTTP/1.1 beside it",
			async () => {
				const origin = await start({
					tls,
					http2: true,
					gracefulShutdown: false,
				});

				// The host that a browser asks for, which HTTP/2 does not send
				// as a header.
				const asked = {
					scheme: "https",
					rawHost: new URL(origin).host,
					url: `${origin}/info`,
				};
				expect(JSON.parse(await getHttp2(origin, "/info"))).toMatchObject(
					asked,
				);
				expect(JSON.parse(await getSecure(`${origin}/info`))).toMatchObject(
					asked,
				);
			},
		);

		test.skipIf(!hasTls || runtime === "bun")(
			"a signal ends an HTTP/2 server with a session that is open",
			async () => {
				const origin = await start({
					tls,
					http2: true,
					gracefulShutdown: 5000,
				});

				await getHttp2(origin, "/info", true);
				child!.kill("SIGTERM");

				expect(await endsWithin(2000)).toBe(0);
			},
		);

		test.skipIf(!hasTls || runtime === "bun")(
			"a signal ends an HTTP/2 server with an HTTP/1.1 connection that is kept alive",
			async () => {
				const origin = await start({
					tls,
					http2: true,
					gracefulShutdown: 5000,
				});

				const agent = new HttpsAgent({ keepAlive: true });
				await new Promise<void>((resolve, reject) => {
					httpsGet(
						`${origin}/info`,
						{ rejectUnauthorized: false, agent },
						(res) => res.resume().on("end", resolve),
					).on("error", reject);
				});
				child!.kill("SIGTERM");

				expect(await endsWithin(2000)).toBe(0);
				agent.destroy();
			},
		);

		test.skipIf(!hasTls || runtime === "bun")(
			"a second signal ends an HTTP/2 server with a request in flight",
			async () => {
				const origin = await start({
					tls,
					http2: true,
					gracefulShutdown: 5000,
				});

				void getHttp2(origin, "/hang").catch(() => {});
				await sleep(200);
				child!.kill("SIGINT");
				await sleep(300);
				child!.kill("SIGINT");

				expect(await endsWithin(2000)).toBe(0);
			},
		);
	});
});

describe("the origin and the proxies of the environment", () => {
	const before = {
		ORIGIN: process.env.ORIGIN,
		TRUST_PROXY: process.env.TRUST_PROXY,
	};
	afterEach(() => {
		for (const name of ["ORIGIN", "TRUST_PROXY"] as const) {
			if (before[name] === undefined) delete process.env[name];
			else process.env[name] = before[name];
		}
	});

	test("are those that were asked for, whatever the environment says", () => {
		process.env.ORIGIN = "https://env.example";
		process.env.TRUST_PROXY = "3";

		expect(forwardingOf({ origin: "http://localhost", proxy: 0 })).toEqual({
			origin: "http://localhost",
			proxy: 0,
		});
	});

	test("are ORIGIN and TRUST_PROXY without them", () => {
		delete process.env.ORIGIN;
		delete process.env.TRUST_PROXY;
		expect(forwardingOf({})).toEqual({ origin: undefined, proxy: undefined });

		process.env.ORIGIN = " https://env.example ";
		process.env.TRUST_PROXY = " 2 ";
		expect(forwardingOf({})).toEqual({
			origin: "https://env.example",
			proxy: 2,
		});

		process.env.ORIGIN = "";
		process.env.TRUST_PROXY = "10.0.0.0/8, 127.0.0.1 ,::1";
		expect(forwardingOf({})).toEqual({
			origin: undefined,
			proxy: ["10.0.0.0/8", "127.0.0.1", "::1"],
		});
	});

	test.each(["true", "yes", "1.5", "-1", "10.0.0.0/40", "loopback", "1,"])(
		"TRUST_PROXY of %j is an error",
		(value) => {
			delete process.env.ORIGIN;
			process.env.TRUST_PROXY = value;
			expect(() => forwardingOf({})).toThrow(TypeError);
			expect(() => forwardingOf({})).toThrow("TRUST_PROXY of the environment");
			// The option is what counts where there is one.
			expect(forwardingOf({ proxy: 1 }).proxy).toBe(1);
		},
	);

	test("an ORIGIN that is none is an error", () => {
		delete process.env.TRUST_PROXY;
		process.env.ORIGIN = "example.com";
		expect(() => forwardingOf({})).toThrow("ORIGIN of the environment");
		expect(forwardingOf({ origin: "https://example.com" }).origin).toBe(
			"https://example.com",
		);
	});

	test("an option that is wrong is an error that does not name the environment", () => {
		delete process.env.ORIGIN;
		delete process.env.TRUST_PROXY;
		expect(() => forwardingOf({ proxy: true as never })).toThrow(
			/^The proxies that are believed/,
		);
	});
});

describe("the port", () => {
	const before = process.env.PORT;
	afterEach(() => {
		if (before === undefined) delete process.env.PORT;
		else process.env.PORT = before;
	});

	test("is the one that was asked for, also 0", () => {
		process.env.PORT = "4000";
		expect(portOf(8080)).toBe(8080);
		expect(portOf(0)).toBe(0);
	});

	test("is PORT of the environment without one", () => {
		process.env.PORT = "4000";
		expect(portOf(undefined)).toBe(4000);
	});

	test.each(["", "  "])("is 3000 with a PORT of %j", (value) => {
		process.env.PORT = value;
		expect(portOf(undefined)).toBe(3000);
	});

	test.each([
		["0", 0],
		["65535", 65535],
		[" 8080 ", 8080],
		["0080", 80],
	])("is %j of the environment as a number", (value, port) => {
		process.env.PORT = value;
		expect(portOf(undefined)).toBe(port);
	});

	test.each([
		"http",
		"abc",
		"99999",
		"65536",
		"-1",
		"80.5",
		"0x50",
		"1e3",
		"80 80",
		"Infinity",
	])("is an error with a PORT of %j, which is no port", (value) => {
		process.env.PORT = value;
		expect(() => portOf(undefined)).toThrow(RangeError);
		expect(() => portOf(undefined)).toThrow(
			`PORT of the environment is "${value}"`,
		);
		// The option is what counts where there is one.
		expect(portOf(8080)).toBe(8080);
	});

	test("is 3000 without PORT", () => {
		delete process.env.PORT;
		expect(portOf(undefined)).toBe(3000);
	});
});
