// What the fixtures of the form reader run, each with the `serve` of its
// runtime: checks of `readFormData` behind a real server, with a client in
// the same runtime. The tests start a fixture and read what it prints.
import assert from "node:assert/strict";
import { bartok } from "../http.ts";
import type { BartokRequest } from "../request.ts";
import { json, text } from "../response.ts";
import {
	gate,
	originOf,
	QUIET,
	runChecks,
	within,
	type Check,
	type Runtime,
} from "../serve/fixture-main.ts";
import type { ServeFn } from "../serve/serve-interface.ts";
import { readFormData } from "./form-data.ts";
import { MultipartError } from "./multipart.ts";
import {
	createBufferSearch,
	createPortableSearch,
	createSearch,
} from "./search.ts";

interface Upload {
	fields: Record<string, string>;
	files: {
		name: string;
		filename: string;
		contentType: string | undefined;
		size: number;
		sum: number;
		// The fields that had come when the file did.
		fieldsBefore: string[];
	}[];
}

const sumOf = (bytes: Uint8Array, sum = 0) => {
	for (const byte of bytes) sum = (sum + byte) >>> 0;
	return sum;
};

// Reads a form as an app would: the fields into memory under a limit, the
// files through, chunk by chunk.
async function upload(
	request: BartokRequest,
	onChunk?: () => void,
): Promise<Upload> {
	const result: Upload = { fields: {}, files: [] };

	for await (const part of readFormData(request)) {
		if (part.filename === undefined) {
			result.fields[part.name] = await part.text(1024);
			continue;
		}

		let size = 0;
		let sum = 0;
		const fieldsBefore = Object.keys(result.fields);
		for await (const chunk of part.stream) {
			size += chunk.length;
			sum = sumOf(chunk, sum);
			onChunk?.();
		}

		result.files.push({
			name: part.name,
			filename: part.filename,
			contentType: part.contentType,
			size,
			sum,
			fieldsBefore,
		});
	}

	return result;
}

// The answers that an app would give for what the reader refuses.
function refusal(error: unknown) {
	if (error instanceof MultipartError) {
		return text(error.code, {
			status: error.code === "contentType" ? 415 : 400,
		});
	}
	if (error instanceof RangeError) return text("too large", { status: 413 });
	throw error;
}

const app = bartok().post("/upload", async ({ request }) => {
	try {
		return json(await upload(request));
	} catch (error) {
		return refusal(error);
	}
});

// Bytes that are not all alike, and have CRs and LFs and dashes in them.
function pattern(size: number): Uint8Array<ArrayBuffer> {
	const bytes = new Uint8Array(size);
	for (let i = 0; i < size; i++) bytes[i] = (i * 31 + (i >> 8)) & 0xff;
	return bytes;
}

const checks: Record<string, Check> = {
	// The tests try the searches on Node. This tries them where they run,
	// and the one that the runtime was given.
	"each search finds what a plain one finds": async (_, runtime) => {
		assert.equal(
			createSearch === createBufferSearch,
			runtime === "bun",
			"the search of Buffer is for Bun",
		);

		const needle = new TextEncoder().encode("\r\n--xy");
		const alphabet = new TextEncoder().encode("\r\n--xy\r-y z");
		let seed = 1204;
		const random = (below: number) => {
			seed = (seed * 1103515245 + 12345) & 0x7fffffff;
			return seed % below;
		};

		const creators = [createSearch, createPortableSearch];
		if (createBufferSearch) creators.push(createBufferSearch);
		const searches = creators.map((create) => create(needle));

		for (let round = 0; round < 2000; round++) {
			const haystack = Uint8Array.from(
				{ length: random(60) },
				() => alphabet[random(alphabet.length)]!,
			);
			const from = random(haystack.length + 1);

			let expected = -1;
			for (let i = from; i + needle.length <= haystack.length; i++) {
				if (needle.every((byte, j) => haystack[i + j] === byte)) {
					expected = i;
					break;
				}
			}

			for (const search of searches) {
				assert.equal(search(haystack, from), expected, `round ${round}`);
			}
		}

		await Promise.resolve();
	},

	"a form with fields and files arrives as it was sent": async (serve) => {
		const server = serve(app, QUIET);
		await server.ready;

		const large = pattern(5 * 1024 * 1024 + 123);
		const small = new TextEncoder().encode("line one\r\nline two\r\n--");

		const form = new FormData();
		form.append("token", "secret");
		form.append("project", "şöyle böyle");
		form.append(
			"large",
			new File([large], "large.bin", { type: "application/x-pattern" }),
		);
		form.append("note", "between the files");
		form.append("small", new File([small], 'a "small" one.txt'));

		const response = await within(
			fetch(`${originOf(server)}/upload`, { method: "POST", body: form }),
			8000,
			"the response",
		);
		assert.equal(response.status, 200);
		assert.deepEqual(await response.json(), {
			fields: {
				token: "secret",
				project: "şöyle böyle",
				note: "between the files",
			},
			files: [
				{
					name: "large",
					filename: "large.bin",
					contentType: "application/x-pattern",
					size: large.length,
					sum: sumOf(large),
					fieldsBefore: ["token", "project"],
				},
				{
					name: "small",
					filename: 'a "small" one.txt',
					contentType: "application/octet-stream",
					size: small.length,
					sum: sumOf(small),
					fieldsBefore: ["token", "project", "note"],
				},
			],
		} satisfies Upload);

		await within(server.close({ force: true }), 2000, "close()");
	},

	"a file is read while it is sent, not after": async (serve) => {
		const first = gate();
		const streaming = bartok().post("/upload", async ({ request }) =>
			json(await upload(request, first.open)),
		);
		const server = serve(streaming, QUIET);
		await server.ready;

		const encoder = new TextEncoder();
		const start = pattern(64 * 1024);
		const rest = pattern(200 * 1024);
		let sentAll = false;

		// The client sends the start of a file, and the rest only when the
		// server has read some of it.
		const body = new ReadableStream<Uint8Array>({
			async start(controller) {
				controller.enqueue(
					encoder.encode(
						'--b\r\nContent-Disposition: form-data; name="file"; filename="f"\r\n\r\n',
					),
				);
				controller.enqueue(start);
				await within(first.promise, 5000, "the server to read the start");
				sentAll = true;
				controller.enqueue(rest);
				controller.enqueue(encoder.encode("\r\n--b--\r\n"));
				controller.close();
			},
		});

		const response = await within(
			fetch(`${originOf(server)}/upload`, {
				method: "POST",
				headers: { "content-type": "multipart/form-data; boundary=b" },
				body,
				duplex: "half",
			} as RequestInit),
			8000,
			"the response",
		);

		assert.equal(sentAll, true);
		assert.equal(response.status, 200);
		const result = (await response.json()) as Upload;
		assert.equal(result.files[0]!.size, start.length + rest.length);
		assert.equal(result.files[0]!.sum, sumOf(rest, sumOf(start)));

		await within(server.close({ force: true }), 2000, "close()");
	},

	"a field over the limit that the app gives is answered with a 413": async (
		serve,
	) => {
		const server = serve(app, QUIET);
		await server.ready;

		const form = new FormData();
		form.append("small", "fits");
		form.append("large", "x".repeat(1025));
		form.append("after", "not read");

		const response = await within(
			fetch(`${originOf(server)}/upload`, { method: "POST", body: form }),
			5000,
			"the response",
		);
		assert.equal(response.status, 413);
		assert.equal(await response.text(), "too large");

		await within(server.close({ force: true }), 2000, "close()");
	},

	"a request that is not a form is refused": async (serve) => {
		const server = serve(app, QUIET);
		await server.ready;

		const response = await within(
			fetch(`${originOf(server)}/upload`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: "{}",
			}),
			5000,
			"the response",
		);
		assert.equal(response.status, 415);
		assert.equal(await response.text(), "contentType");

		await within(server.close({ force: true }), 2000, "close()");
	},

	"a form that ends early or is not one is refused": async (serve) => {
		const server = serve(app, QUIET);
		await server.ready;

		const post = (body: string) =>
			within(
				fetch(`${originOf(server)}/upload`, {
					method: "POST",
					headers: { "content-type": "multipart/form-data; boundary=b" },
					body,
				}),
				5000,
				"the response",
			);

		const cut = await post(
			'--b\r\nContent-Disposition: form-data; name="a"\r\n\r\nvalue',
		);
		assert.equal(cut.status, 400);
		assert.equal(await cut.text(), "truncated");

		const nameless = await post("--b\r\n\r\nvalue\r\n--b--\r\n");
		assert.equal(nameless.status, 400);
		assert.equal(await nameless.text(), "malformed");

		const empty = await post("");
		assert.equal(empty.status, 400);
		assert.equal(await empty.text(), "truncated");

		await within(server.close({ force: true }), 2000, "close()");
	},

	"many small fields arrive in order": async (serve) => {
		const counting = bartok().post("/upload", async ({ request }) => {
			let count = 0;
			let inOrder = true;
			for await (const part of readFormData(request)) {
				const value = await part.text(64);
				inOrder &&= part.name === `field${count}` && value === `value ${count}`;
				count++;
			}
			return json({ count, inOrder });
		});
		const server = serve(counting, QUIET);
		await server.ready;

		const form = new FormData();
		for (let i = 0; i < 5000; i++) form.append(`field${i}`, `value ${i}`);

		const response = await within(
			fetch(`${originOf(server)}/upload`, { method: "POST", body: form }),
			8000,
			"the response",
		);
		assert.deepEqual(await response.json(), { count: 5000, inOrder: true });

		await within(server.close({ force: true }), 2000, "close()");
	},
};

/** The names of the checks, for the tests to have one test for each. */
export const CHECKS = Object.keys(checks);

export function main(serve: ServeFn, runtime: Runtime): Promise<never> {
	return runChecks(checks, serve, runtime);
}
