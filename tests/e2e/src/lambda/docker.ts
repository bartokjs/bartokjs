// Runs a function in Lambda's own runtime for Node.js, in the container
// image that AWS publishes for it, behind a stand-in for a function URL.
//
// The runtime is a program that asks a service of Lambda, the Runtime API,
// for the next event, invokes the function, and posts what it answered.
// Here that service is a server of this file: it hands out the events that
// the stand-in makes of the requests that come to it, and sends the answers
// back. So the function, the runtime and its `awslambda` are AWS's, and
// what is in front of them is not: a function URL is seen on AWS.
//
// It needs Docker, and the image, which is pulled when it is not there.
// Without Docker the tests that need this are skipped.
import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import {
	createServer,
	type IncomingMessage,
	type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PRELUDE_TYPE } from "../../../../packages/bartokjs/src/adapter-aws-lambda/fixture-awslambda.ts";
import {
	eventOf,
	isPath,
	sendResult,
	sendStreamed,
} from "../../../../packages/bartokjs/src/adapter-aws-lambda/fixture-function-url.ts";
import type {
	LambdaEvent,
	LambdaResult,
} from "../../../../packages/bartokjs/src/adapter-aws-lambda/lambda-event.ts";
import { bundle } from "../bundle.ts";

const IMAGE = "public.ecr.aws/lambda/nodejs:24";

export function hasDocker(): boolean {
	const found = spawnSync("docker", ["info"], { stdio: "ignore" }).status === 0;
	if (!found && process.env.CI === "true") {
		throw new Error(
			"Docker is not there to run the tests of AWS Lambda with, and in CI they are not skipped",
		);
	}
	return found;
}

export interface RunningFunction {
	origin: string;
	/** What the function and the runtime printed since the last call. */
	printed(): string;
	stop(): Promise<void>;
}

interface Invocation {
	id: string;
	event: LambdaEvent;
	response: ServerResponse;
}

const listening = (server: ReturnType<typeof createServer>) =>
	new Promise<number>((resolve) => {
		server.listen(0, "127.0.0.1", () => {
			resolve((server.address() as AddressInfo).port);
		});
	});

/**
 * Starts the function whose entry is the file at `input`, which exports it
 * as `handler`, with the files of the directory `files` beside it.
 */
export async function startInLambda(
	input: string,
	files?: { from: string; as: string },
): Promise<RunningFunction> {
	const dir = mkdtempSync(join(tmpdir(), "bartok-lambda-"));
	writeFileSync(
		join(dir, "index.mjs"),
		await bundle(input, { platform: "node" }),
	);
	if (files) cpSync(files.from, join(dir, files.as), { recursive: true });

	// The events that wait for the runtime, the runtime when it waits for
	// an event, and the ones that it has and has not answered yet.
	const waiting: Invocation[] = [];
	let asking: ServerResponse | undefined;
	const invoked = new Map<string, Invocation>();
	let ready: (() => void) | undefined;
	let failed: ((error: Error) => void) | undefined;

	function hand(): void {
		if (!asking || waiting.length === 0) return;

		const invocation = waiting.shift()!;
		invoked.set(invocation.id, invocation);
		asking
			.writeHead(200, {
				"content-type": "application/json",
				"lambda-runtime-aws-request-id": invocation.id,
				"lambda-runtime-deadline-ms": String(Date.now() + 30_000),
				"lambda-runtime-invoked-function-arn":
					"arn:aws:lambda:us-east-1:123456789012:function:testbed",
				"lambda-runtime-trace-id": `Root=1-00000000-${"0".repeat(24)}`,
			})
			.end(JSON.stringify(invocation.event));
		asking = undefined;
	}

	const read = async (request: IncomingMessage) => {
		const chunks: Buffer[] = [];
		for await (const chunk of request) chunks.push(chunk as Buffer);
		return Buffer.concat(chunks);
	};

	// A function that failed: an answer that has not begun is a 502, and
	// one that has is broken off.
	const fail = (response: ServerResponse) => {
		if (response.headersSent) response.destroy();
		else response.writeHead(502).end();
	};

	// The Runtime API, as far as the runtime uses it.
	const api = createServer((request, response) => {
		const accepted = () => {
			response
				.writeHead(202, { "content-type": "application/json" })
				.end('{"status":"OK"}');
		};

		const url = request.url ?? "";
		if (url === "/2018-06-01/runtime/invocation/next") {
			asking = response;
			ready?.();
			hand();
			return;
		}

		if (url === "/2018-06-01/runtime/init/error") {
			void read(request).then((body) => {
				accepted();
				failed?.(new Error(`The function could not start: ${String(body)}`));
			});
			return;
		}

		const found =
			/^\/2018-06-01\/runtime\/invocation\/([^/]+)\/(response|error)$/.exec(
				url,
			);
		const invocation = found && invoked.get(decodeURIComponent(found[1]!));
		if (!found || !invocation) {
			response.writeHead(404).end();
			return;
		}

		invoked.delete(invocation.id);
		const to = invocation.response;

		if (found[2] === "error") {
			void read(request).then(() => {
				fail(to);
				accepted();
			});
			return;
		}

		if (
			request.headers["lambda-runtime-function-response-mode"] !== "streaming"
		) {
			void read(request).then((body) => {
				sendResult(JSON.parse(body.toString()) as LambdaResult, to);
				accepted();
			});
			return;
		}

		// A response that is streamed. What was written without a prelude
		// is the body of a 200.
		const parse =
			request.headers["content-type"] === PRELUDE_TYPE
				? sendStreamed(to)
				: (chunk: Buffer) => to.write(chunk);
		request.on("data", parse);
		request.on("end", () => {
			// A function that failed says so behind what it wrote.
			if (request.trailers["lambda-runtime-function-error-type"]) fail(to);
			else to.end();
			accepted();
		});
		request.on("error", () => fail(to));
	});

	// The stand-in for the function URL.
	const front = createServer((request, response) => {
		if (!isPath(request.url)) {
			response.writeHead(400).end();
			return;
		}

		const id = randomUUID();
		void eventOf(request, id).then((event) => {
			waiting.push({ id, event, response });
			hand();
		});
	});
	front.on("connect", (_request, socket) => {
		socket.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
	});

	const [apiPort, frontPort] = await Promise.all([
		listening(api),
		listening(front),
	]);

	// On Linux a container reaches this machine's own address when it is on
	// its network. Elsewhere Docker runs in a machine of its own, which has
	// a name for this one.
	const onLinux = process.platform === "linux";
	const name = `bartok-testbed-${randomUUID()}`;
	let output = "";
	const container = spawn(
		"docker",
		[
			"run",
			"--rm",
			"--name",
			name,
			...(onLinux ? ["--network", "host"] : []),
			"--volume",
			`${dir}:/var/task:ro`,
			"--env",
			`AWS_LAMBDA_RUNTIME_API=${onLinux ? "127.0.0.1" : "host.docker.internal"}:${String(apiPort)}`,
			"--env",
			"AWS_LAMBDA_FUNCTION_NAME=testbed",
			"--env",
			"AWS_LAMBDA_FUNCTION_VERSION=$LATEST",
			"--env",
			"AWS_LAMBDA_FUNCTION_MEMORY_SIZE=128",
			"--env",
			"AWS_LAMBDA_LOG_GROUP_NAME=/aws/lambda/testbed",
			"--env",
			"AWS_LAMBDA_LOG_STREAM_NAME=testbed",
			"--env",
			"AWS_REGION=us-east-1",
			IMAGE,
			"index.handler",
		],
		{ stdio: ["ignore", "pipe", "pipe"] },
	);
	container.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
	container.stderr.on("data", (chunk: Buffer) => (output += chunk.toString()));

	const stop = async () => {
		spawnSync("docker", ["rm", "--force", name], { stdio: "ignore" });
		container.kill();
		for (const server of [api, front]) {
			server.close();
			server.closeAllConnections();
		}
		// The container may have left files of its user in the directory.
		await new Promise((resolve) => setTimeout(resolve, 100));
		rmSync(dir, { recursive: true, force: true });
	};

	try {
		await new Promise<void>((resolve, reject) => {
			ready = resolve;
			failed = reject;
			container.once("error", reject);
			container.once("exit", (code) => {
				reject(
					new Error(
						`The container stopped with code ${String(code)}, having printed: ${output}`,
					),
				);
			});
		});
	} catch (error) {
		await stop();
		throw error;
	}

	return {
		origin: `http://127.0.0.1:${String(frontPort)}`,
		printed() {
			const all = output;
			output = "";
			return all;
		},
		stop,
	};
}
