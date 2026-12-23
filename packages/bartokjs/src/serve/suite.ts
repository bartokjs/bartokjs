// The tests of a `serve()`: a fixture is run with a runtime, which either
// checks the server from inside the runtime or starts one for these tests
// to talk to and to send signals to. Vitest itself runs on Node here.
//
// Called once for each `serve()` of the core (`serve.test.ts`), and by a
// package that has one of its own, as `@bartokjs/uwebsockets` does.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { get as httpGet, type IncomingMessage } from "node:http";
import { connect as connectHttp2 } from "node:http2";
import { Agent as HttpsAgent, get as httpsGet } from "node:https";
import {
	connect as connectTcp,
	createServer as createTcpServer,
	type AddressInfo,
	type Socket,
} from "node:net";
import { connect as connectTls } from "node:tls";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { CHECKS, type FixtureOptions, type Runtime } from "./fixture-main.ts";
import { hasRuntime } from "./fixture-runtime.ts";

/** A `serve()` to test: what it runs on, and how its fixture is started. */
export interface ServeSuite {
	runtime: Runtime;
	command: string;
	args: string[];
}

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

// Windows has no signals: `kill()` ends a process there at once, whatever
// it listens for, so what a server does when one comes cannot be asked.
const noSignals = process.platform === "win32";
const signalled = test.skipIf(noSignals);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function describeServe({ runtime, command, args }: ServeSuite): void {
	describe(`serve() on ${runtime}`, () => {
		const found = hasRuntime(command);
		const noHttp2 = runtime === "uwebsockets";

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
				// A server that was killed leaves the file of its socket.
				rmSync(unix, { force: true });
			});

			// Starts a server and gives its origin, which is read from the line
			// that the server logs.
			// Until the server holds the request that was just sent to `/slow`
			// or `/hang`: a signal after some time may come before a busy
			// machine has let the request in.
			async function held(origin: string): Promise<void> {
				for (let asked = 0; asked < 400; asked++) {
					const response = await fetch(`${origin}/held`);
					if ((await response.text()) !== "0") return;
					await sleep(5);
				}
			}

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
						reject(
							new Error(`The server stopped with code ${code}: ${output}`),
						);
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

			signalled(
				"a signal lets a request in flight finish, and ends the process",
				async () => {
					const origin = await start({ gracefulShutdown: 5000 });

					const answer = fetch(`${origin}/slow`).then((r) => r.text());
					await held(origin);
					child!.kill("SIGTERM");

					expect(await answer).toBe("late");
					expect(await endsWithin(2000)).toBe(0);
					// Nobody can press a key for a SIGTERM.
					expect(output).toContain("Shutting down in 5 seconds...\n");
					expect(output).toContain("Server closed.");
				},
			);

			signalled(
				"the countdown is one line where the output is no terminal",
				async () => {
					const origin = await start({ gracefulShutdown: 1500 });

					void fetch(`${origin}/hang`).catch(() => {});
					await held(origin);
					child!.kill("SIGINT");

					expect(await endsWithin(3000)).toBe(0);
					expect(output.match(/Shutting down.*/g)).toEqual([
						"Shutting down in 2 seconds... Press Ctrl+C again to force.",
					]);
				},
			);

			signalled(
				"a signal ends the process when every server has closed, not the first",
				async () => {
					const origin = await start({ gracefulShutdown: 5000, idle: true });

					// The other server has nothing to wait for, and is closed at once.
					const answer = fetch(`${origin}/slow`).then(
						(r) => r.text(),
						() => "cut off",
					);
					await held(origin);
					child!.kill("SIGTERM");

					expect(await answer).toBe("late");
					expect(await endsWithin(2000)).toBe(0);
				},
			);

			signalled(
				"a connection that is kept alive does not keep the server",
				async () => {
					const origin = await start({ gracefulShutdown: 5000 });

					// `fetch` keeps the connection for the next request.
					await (await fetch(`${origin}/info`)).text();
					child!.kill("SIGTERM");

					expect(await endsWithin(2000)).toBe(0);
				},
			);

			signalled("a second signal does not wait", async () => {
				const origin = await start({ gracefulShutdown: 5000 });

				const answer = fetch(`${origin}/hang`).then(
					() => "answered",
					() => "cut off",
				);
				await held(origin);
				child!.kill("SIGINT");
				await sleep(300);
				expect(child!.exitCode).toBe(null);
				child!.kill("SIGINT");

				expect(await endsWithin(2000)).toBe(0);
				expect(await answer).toBe("cut off");
			});

			signalled(
				"after a signal, what onClosed returns is waited for",
				async () => {
					const origin = await start({ gracefulShutdown: 5000, closes: 300 });
					// The line that was read may come before the signals are
					// listened for: an answer does not.
					await (await fetch(`${origin}/info`)).text();
					child!.kill("SIGTERM");

					expect(await endsWithin(3000)).toBe(0);
					expect(output).toContain("closing the rest\nthe rest is closed\n");
				},
			);

			signalled(
				"a second signal ends the wait for what onClosed returns",
				async () => {
					const origin = await start({
						gracefulShutdown: 5000,
						closes: "never",
					});
					await (await fetch(`${origin}/info`)).text();
					child!.kill("SIGINT");
					await sleep(300);
					expect(output).toContain("closing the rest");
					expect(child!.exitCode).toBe(null);
					child!.kill("SIGINT");

					expect(await endsWithin(2000)).toBe(0);
				},
			);

			signalled(
				"and so does the time that the connections were given",
				async () => {
					const origin = await start({
						gracefulShutdown: 300,
						closes: "never",
					});
					await (await fetch(`${origin}/info`)).text();
					child!.kill("SIGTERM");

					expect(await endsWithin(2000)).toBe(0);
					expect(output).toContain("closing the rest");
				},
			);

			signalled("the time that is given runs out", async () => {
				const origin = await start({ gracefulShutdown: 300 });

				const answer = fetch(`${origin}/hang`).then(
					() => "answered",
					() => "cut off",
				);
				await held(origin);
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

			signalled("is quiet with silent", async () => {
				output = "";
				// It does not say where it listens, or that it does: it is
				// given a port, which is asked until something is there. A
				// signal that comes before the server has started ends the
				// process as a signal does.
				const port = await new Promise<number>((resolve) => {
					const probe = createTcpServer().listen(0, "127.0.0.1", () => {
						const free = (probe.address() as AddressInfo).port;
						probe.close(() => resolve(free));
					});
				});
				const started = spawn(
					command,
					[
						...args,
						"serve",
						JSON.stringify({ silent: true, gracefulShutdown: 5000, port }),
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
				for (;;) {
					const listens = await new Promise<boolean>((resolve) => {
						const socket = connectTcp(port, "127.0.0.1");
						socket.once("connect", () => {
							socket.destroy();
							resolve(true);
						});
						socket.once("error", () => resolve(false));
					});
					if (listens) break;
					await sleep(20);
				}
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

			// One request on a Unix domain socket, as a proxy on the machine
			// sends it: over TLS if asked.
			function getUnix(
				socketPath: string,
				path: string,
				secure = false,
			): Promise<string> {
				return new Promise((resolve, reject) => {
					const options = {
						socketPath,
						path,
						headers: { host: "example.com", "x-forwarded-for": "203.0.113.7" },
						agent: false as const,
						rejectUnauthorized: false,
					};
					const read = (response: IncomingMessage): void => {
						let body = "";
						response.on("data", (chunk: Buffer) => (body += chunk.toString()));
						response.on("end", () => resolve(body));
					};
					(secure ? httpsGet(options, read) : httpGet(options, read)).on(
						"error",
						reject,
					);
				});
			}

			// A short path: that of a socket has about a hundred bytes.
			const unix = join(tmpdir(), `bartok-${process.pid}-${runtime}.sock`);

			test.skipIf(process.platform === "win32")(
				"on a Unix domain socket it says where it listens, and a signal removes the file",
				async () => {
					const where = await start({ unix, proxy: 1, gracefulShutdown: 5000 });

					expect(where).toBe(`unix:${unix}`);
					expect(JSON.parse(await getUnix(unix, "/info"))).toMatchObject({
						scheme: "http",
						rawHost: "example.com",
						url: "http://example.com/info",
						remoteAddress: "203.0.113.7",
					});

					child!.kill("SIGTERM");
					expect(await endsWithin(2000)).toBe(0);
					expect(existsSync(unix)).toBe(false);
				},
			);

			// Deno has no TLS there, and refuses the two together.
			test.skipIf(
				!hasTls || process.platform === "win32" || runtime === "deno",
			)(
				"with tls a server on a Unix domain socket is an HTTPS server",
				async () => {
					await start({ unix, tls, gracefulShutdown: false });

					expect(JSON.parse(await getUnix(unix, "/info", true))).toMatchObject({
						scheme: "https",
						remoteAddress: null,
					});
				},
			);

			// The forms of a key that one runtime alone takes go there, and
			// make an HTTPS server as `tls` does.
			test.skipIf(!hasTls || runtime === "uwebsockets")(
				"with the keys among the options of the runtime it is an HTTPS server",
				async () => {
					const keys = {
						key: readFileSync(keyFile, "utf8"),
						cert: readFileSync(certFile, "utf8"),
					};
					const origin = await start({
						platform: runtime === "bun" ? { tls: keys } : keys,
						gracefulShutdown: false,
					});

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

				test.skipIf(!hasTls).each(kinds || noSignals)(
					"a connection that sent no request does not keep the server ($name)",
					async ({ options }) => {
						const origin = await start({
							...options,
							platform: { dropPreRequestSockets: true },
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

				test.skipIf(!hasTls).each(kinds || noSignals)(
					"a connection with half a request on it is left to send the rest ($name)",
					async ({ options }) => {
						const origin = await start({
							...options,
							platform: { dropPreRequestSockets: true },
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

			test.skipIf(!hasTls || noHttp2)(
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

			// Deno has no TLS on a Unix domain socket.
			test.skipIf(
				!hasTls ||
					noHttp2 ||
					runtime === "deno" ||
					process.platform === "win32",
			)("HTTP/2 with tls on a Unix domain socket", async () => {
				await start({ unix, tls, http2: true, gracefulShutdown: false });

				const body = await new Promise<string>((resolve, reject) => {
					const session = connectHttp2("https://example.com", {
						createConnection: () =>
							connectTls({
								path: unix,
								ALPNProtocols: ["h2"],
								rejectUnauthorized: false,
							}),
					});
					session.on("error", reject);
					const stream = session.request({ ":path": "/info" });
					let received = "";
					stream.on("data", (chunk: Buffer) => (received += chunk.toString()));
					stream.on("end", () => {
						session.close();
						resolve(received);
					});
					stream.on("error", reject);
					stream.end();
				});
				// The client of Node writes the port into the authority.
				expect(JSON.parse(body)).toMatchObject({
					scheme: "https",
					rawHost: "example.com:443",
					url: "https://example.com/info",
					remoteAddress: null,
				});
			});

			test.skipIf(!hasTls || noHttp2 || noSignals)(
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

			test.skipIf(!hasTls || noHttp2 || noSignals)(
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

			test.skipIf(!hasTls || noHttp2 || noSignals)(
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
}
