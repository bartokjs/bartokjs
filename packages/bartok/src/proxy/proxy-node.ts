// `proxy()` on Node: the other server is asked through `node:http`, which
// passes a body on as it was encoded. The package's conditions give this
// file to Node (`bartokjs/proxy`), after those of the runtimes that say
// `node` of themselves too. It does not ask whether this is Node: what is
// given this file and is none (a tool that resolves as Node does) asks
// through the `node:http` that it has, or fails where it has none.
import type { ClientRequest, IncomingMessage } from "node:http";
import type { Mount } from "../mount.ts";
import type { BartokRequest, BaseContext } from "../request.ts";
import { BartokResponse } from "../response.ts";
import { makeProxy, NOT_PASSED, tokens, type ProxyOptions } from "./base.ts";

export type { ProxyOptions } from "./base.ts";

/** `proxy()`, as `proxy.ts` says it, with `node:http`. */
export function proxy<Ctx extends BaseContext = BaseContext>(
	target: string | URL,
	options: ProxyOptions<Ctx> = {},
): Mount<Ctx> {
	return makeProxy(target, options, askNode, false);
}

// Loaded when the first request is passed on.
let http: typeof import("node:http") | undefined;
let https: typeof import("node:https") | undefined;

async function askNode(
	request: BartokRequest,
	secure: boolean,
	target: { hostname: string; port: string | number },
	path: string,
	headers: Record<string, string>,
	timeout: number | undefined,
	late: Error,
): Promise<BartokResponse> {
	const lib = secure
		? (https ??= await import("node:https"))
		: (http ??= await import("node:http"));

	const method = request.method;
	const upstream = lib.request({
		hostname: target.hostname,
		port: target.port,
		method,
		path,
		headers,
		signal: request.abortSignal,
	});

	const answer = new Promise<IncomingMessage>((resolve, reject) => {
		upstream.once("response", resolve);
		// Not once: a connection that breaks after the answer began says so
		// here too, and an error that nobody listens for stops the process.
		upstream.on("error", reject);
	});

	let timer: ReturnType<typeof setTimeout> | undefined;
	if (timeout !== undefined) {
		timer = setTimeout(() => upstream.destroy(late), timeout);
	}

	// A body is there when the request says so. One of HTTP/2 need not say:
	// what may have one is read, and ends at once when it has none.
	const length = headers["content-length"];
	const has =
		length !== undefined
			? length !== "0"
			: request.headers.has("transfer-encoding") ||
				(method !== "GET" && method !== "HEAD");

	if (has) {
		pump(request.stream, upstream).catch((error: unknown) => {
			upstream.destroy(
				error instanceof Error ? error : new Error(String(error)),
			);
		});
	} else {
		upstream.end();
	}

	let response: IncomingMessage;
	try {
		response = await answer;
	} finally {
		clearTimeout(timer);
	}

	const passed: [string, string][] = [];
	const named = response.headers.connection;
	const listed = named === undefined ? undefined : tokens(named);
	const all = response.rawHeaders;
	for (let i = 0; i < all.length; i += 2) {
		const name = all[i]!.toLowerCase();
		if (NOT_PASSED.has(name) || listed?.includes(name)) continue;
		passed.push([name, all[i + 1]!]);
	}

	const status = response.statusCode!;
	let body: AsyncIterable<Uint8Array> | null = response;
	if (method === "HEAD" || status === 204 || status === 304) {
		// Nothing comes, and the connection is free when that was read.
		response.resume();
		body = null;
	}

	return new BartokResponse(body, { status, headers: passed });
}

// Writes the body of the request to the other server, no faster than it
// takes it.
async function pump(
	body: AsyncIterable<Uint8Array>,
	upstream: ClientRequest,
): Promise<void> {
	for await (const chunk of body) {
		if (upstream.destroyed) return;
		if (!upstream.write(chunk)) {
			await new Promise<void>((resolve) => {
				const done = () => {
					upstream.off("drain", done);
					upstream.off("close", done);
					resolve();
				};

				upstream.on("drain", done);
				upstream.on("close", done);
			});
		}
	}

	upstream.end();
}
