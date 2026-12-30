// Written from the blocks of writing-an-adapter.md: change it there.
import type {
	BartokRequest,
	BaseContext,
	Handler,
	SerializedResponse,
} from "bartokjs";
import {
	HANDLER,
	isValidHost,
	parseRewriteTarget,
	printError,
} from "bartokjs/adapter";
import type { IncomingMessage } from "./messages.ts";

export type AnyHandler = Handler<BaseContext, SerializedResponse, any>;

declare module "bartokjs" {
	interface Adapters {
		message: { name: "message"; message: IncomingMessage };
	}
}

export class MessageRequest implements BartokRequest {
	readonly #message: IncomingMessage;
	readonly #handler: AnyHandler;
	readonly #pending: Promise<unknown>[];
	#path: string;
	#bodyUsed = false;

	readonly headers: Headers;
	readonly originalPath: string;
	readonly queryString: string;
	readonly scheme = "https";
	readonly remoteAddress = null;
	readonly aborted = false;
	readonly abortSignal = undefined;
	readonly closingSignal = undefined;

	constructor(
		message: IncomingMessage,
		handler: AnyHandler,
		pending: Promise<unknown>[],
		path: string,
		queryString: string,
	) {
		this.#message = message;
		this.#handler = handler;
		this.#pending = pending;
		this.#path = this.originalPath = path;
		this.queryString = queryString;
		this.headers = new Headers(message.headers);
	}

	get [HANDLER]() {
		return this.#handler;
	}

	get adapter() {
		return { name: "message" as const, message: this.#message };
	}

	get method() {
		return this.#message.method;
	}

	get path() {
		return this.#path;
	}

	rewrite(path: string) {
		this.#path = parseRewriteTarget(path);
	}

	get rawHost() {
		return this.headers.get("host") ?? "localhost";
	}

	toURL() {
		return isValidHost(this.rawHost)
			? new URL(
					`${this.scheme}://${this.rawHost}${this.#path}${this.queryString}`,
				)
			: null;
	}

	get bodyUsed() {
		return this.#bodyUsed;
	}

	bytes(maxSize: number) {
		if (this.#bodyUsed) throw new TypeError("Body already used");
		this.#bodyUsed = true;

		const bytes = new TextEncoder().encode(this.#message.body ?? "");
		if (maxSize && bytes.length > maxSize) {
			throw new RangeError("Max size exceeded");
		}
		return bytes;
	}

	text(maxSize: number) {
		return new TextDecoder().decode(this.bytes(maxSize));
	}

	get stream() {
		const bytes = this.bytes(0);
		return (async function* () {
			yield bytes;
		})();
	}

	toWebRequest(path = this.#path) {
		const hasBody = this.method !== "GET" && this.method !== "HEAD";
		return new Request(
			`${this.scheme}://${this.rawHost}${path}${this.queryString}`,
			{
				method: this.method,
				headers: this.headers,
				body: hasBody ? this.bytes(0) : undefined,
			},
		);
	}

	waitUntil(promise: Promise<unknown>) {
		this.#pending.push(promise.catch((error) => this.reportError(error)));
	}

	reportError(error: unknown) {
		(this.#handler.onUnhandledError ?? printError)(error, { request: this });
	}
}
