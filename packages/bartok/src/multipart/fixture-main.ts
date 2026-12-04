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
import { createFormData, KeepingFormData } from "./keeping-form-data.ts";
import { MultipartError } from "./multipart.ts";
import { parseFormData, type UploadHandler } from "./parse-form-data.ts";
import {
	createBufferSearch,
	createPortableSearch,
	createSearch,
} from "./search.ts";
import { StoredFile } from "./stored-file.ts";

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

// A storage in memory: a file goes to it as it comes, and a stored file is
// what the form has for it.
const objects = new Map<string, Uint8Array>();

const store: UploadHandler = async (file) => {
	const chunks: Uint8Array[] = [];
	let size = 0;
	for await (const chunk of file.stream) {
		chunks.push(chunk.slice());
		size += chunk.length;
	}

	const bytes = new Uint8Array(size);
	let offset = 0;
	for (const chunk of chunks) {
		bytes.set(chunk, offset);
		offset += chunk.length;
	}
	objects.set(file.filename, bytes);

	return new StoredFile({
		name: file.filename,
		type: file.contentType,
		size,
		async *open(start, end) {
			// In pieces, as a storage gives a file.
			for (let i = start; i < end; i += 64 * 1024) {
				yield await Promise.resolve(
					bytes.subarray(i, Math.min(i + 64 * 1024, end)),
				);
			}
		},
		remove: () => void objects.delete(file.filename),
	});
};

const storedFile = (name: string, content: string) =>
	new StoredFile({
		name,
		type: "text/plain",
		size: content.length,
		async *open(start, end) {
			yield await Promise.resolve(
				new TextEncoder().encode(content.slice(start, end)),
			);
		},
	});

// A form as a list that can be compared: a file by what it is.
async function listed(form: FormData): Promise<unknown[]> {
	const list = [];
	for (const [name, value] of form) {
		list.push(
			typeof value === "string"
				? [name, value]
				: [name, "file", value.name, value.type, await value.text()],
		);
	}
	return list;
}

const formChecks: Record<string, Check> = {
	// Why there is a FormData of our own, and for which runtime. When this
	// fails for Bun, its FormData has learned to keep a file, and ours can go.
	"the FormData of the runtime keeps a stored file, but for that of Bun":
		async (_, runtime) => {
			const file = storedFile("a.txt", "stored");
			const own = new FormData();
			own.append("file", file);
			const got = own.get("file") as File;

			if (runtime === "bun") {
				assert.notEqual(got, file);
				assert.equal(got.size, 0);
			} else {
				assert.equal(got, file);
				assert.equal(got.size, 6);
				assert.equal(await got.text(), "stored");
			}

			assert.equal(
				createFormData() instanceof KeepingFormData,
				runtime === "bun",
				"the FormData that keeps is for Bun",
			);
			await Promise.resolve();
		},

	"the FormData that keeps does what that of the runtime does": async () => {
		let seed = 7;
		const random = (below: number) => {
			seed = (seed * 1103515245 + 12345) & 0x7fffffff;
			return seed % below;
		};

		const names = ["a", "b", "c", "1"];
		const values: (() => string | Blob)[] = [
			() => "text",
			() => "",
			() => new Blob(["blob"], { type: "text/x-blob" }),
			() => new File(["file"], "f.txt", { type: "text/x-file" }),
			() => 42 as unknown as string,
			() => null as unknown as string,
		];

		for (let round = 0; round < 100; round++) {
			const ours = new KeepingFormData();
			const theirs = new FormData();

			for (let step = 0; step < 12; step++) {
				const name = names[random(names.length)]!;
				const value = values[random(values.length)]!();
				const filename = random(4) === 0 ? "renamed.bin" : undefined;
				const operation = random(10);

				for (const form of [ours, theirs]) {
					if (operation < 5) {
						if (value instanceof Blob && filename !== undefined) {
							form.append(name, value, filename);
						} else form.append(name, value);
					} else if (operation < 8) {
						if (value instanceof Blob && filename !== undefined) {
							form.set(name, value, filename);
						} else form.set(name, value);
					} else {
						form.delete(name);
					}
				}

				assert.equal(ours.has(name), theirs.has(name), `round ${round}`);
			}

			const expected = await listed(theirs);
			assert.deepEqual(await listed(ours), expected, `round ${round}`);
			assert.deepEqual([...ours.keys()], [...theirs.keys()]);
			assert.equal(ours.getAll("a").length, theirs.getAll("a").length);
			assert.equal(ours.get("missing"), null);

			// What reads the form underneath finds the same too.
			assert.deepEqual(
				// eslint-disable-next-line @typescript-eslint/no-deprecated -- the reader of the platform is what ours is compared with
				await listed(await new Response(ours).formData()),
				// eslint-disable-next-line @typescript-eslint/no-deprecated -- the reader of the platform is what ours is compared with
				await listed(await new Response(theirs).formData()),
				`round ${round}, as a body`,
			);
		}
	},

	"a form that is parsed has the files that were stored": async (serve) => {
		const storing = bartok().post(
			"/store",
			parseFormData({ upload: store, maxFileSize: 8 * 1024 * 1024 }),
			async ({ body }) => {
				const large = body.get("large") as File as StoredFile;
				const small = body.get("small") as File as StoredFile;
				// The small one is not kept.
				await large.keep();

				let size = 0;
				let sum = 0;
				for await (const chunk of large.stream()) {
					size += chunk.length;
					sum = sumOf(chunk, sum);
				}

				const seen: unknown[] = [];
				body.forEach((value, name) => seen.push([name, typeof value]));

				return json({
					formData: body instanceof FormData,
					tag: Object.prototype.toString.call(body),
					keys: [...body.keys()],
					seen,
					project: body.get("project"),
					stored: large instanceof StoredFile && small instanceof StoredFile,
					file: large instanceof File,
					same:
						body.getAll("large")[0] === (large as File) &&
						Object.fromEntries(body).large === (large as File) &&
						[...body.values()][1] === (large as File),
					large: [large.name, large.type, large.size],
					read: [size, sum],
					tail: [...(await large.slice(-4).bytes())],
					small: [small.name, small.size, await small.text()],
					middle: await small.slice(5, 8).text(),
					kept: [...objects.keys()],
				});
			},
		);
		const server = serve(storing, QUIET);
		await server.ready;

		const large = pattern(3 * 1024 * 1024 + 77);
		const form = new FormData();
		form.append("project", "42");
		form.append(
			"large",
			new File([large], "large.bin", { type: "application/x-pattern" }),
		);
		form.append("small", new File(["line one\r\nline two"], "small.txt"));

		const response = await within(
			fetch(`${originOf(server)}/store`, { method: "POST", body: form }),
			8000,
			"the response",
		);
		assert.equal(response.status, 200);
		assert.deepEqual(await response.json(), {
			formData: true,
			tag: "[object FormData]",
			keys: ["project", "large", "small"],
			seen: [
				["project", "string"],
				["large", "object"],
				["small", "object"],
			],
			project: "42",
			stored: true,
			file: true,
			same: true,
			large: ["large.bin", "application/x-pattern", large.length],
			read: [large.length, sumOf(large)],
			tail: [...large.subarray(-4)],
			small: ["small.txt", 18, "line one\r\nline two"],
			middle: "one",
			kept: ["large.bin", "small.txt"],
		});

		// What was not kept is gone when the request is done.
		assert.deepEqual([...objects.keys()], ["large.bin"]);
		objects.clear();
		await within(server.close({ force: true }), 2000, "close()");
	},

	"a form that is not multipart is parsed too": async (serve) => {
		const echo = bartok().post("/form", parseFormData(), ({ body }) =>
			json([...body]),
		);
		const server = serve(echo, QUIET);
		await server.ready;

		const response = await within(
			fetch(`${originOf(server)}/form`, {
				method: "POST",
				body: new URLSearchParams([
					["title", "şöyle böyle"],
					["tag", "one"],
					["tag", "two"],
				]),
			}),
			5000,
			"the response",
		);
		assert.equal(response.status, 200);
		assert.deepEqual(await response.json(), [
			["title", "şöyle böyle"],
			["tag", "one"],
			["tag", "two"],
		]);

		await within(server.close({ force: true }), 2000, "close()");
	},

	"a form over a limit is answered with a 413, and what was stored is removed":
		async (serve) => {
			const storing = bartok().post(
				"/store",
				parseFormData({ upload: store, maxFileSize: 1024 }),
				() => json(null),
			);
			const server = serve(storing, QUIET);
			await server.ready;

			const form = new FormData();
			form.append("first", new File(["fits"], "first.txt"));
			form.append("second", new File([pattern(4096)], "second.bin"));

			const response = await within(
				fetch(`${originOf(server)}/store`, { method: "POST", body: form }),
				5000,
				"the response",
			);
			assert.equal(response.status, 413);
			await response.arrayBuffer();
			assert.deepEqual([...objects.keys()], []);

			await within(server.close({ force: true }), 2000, "close()");
		},
};

Object.assign(checks, formChecks);

/** The names of the checks, for the tests to have one test for each. */
export const CHECKS = Object.keys(checks);

export function main(serve: ServeFn, runtime: Runtime): Promise<never> {
	return runChecks(checks, serve, runtime);
}
