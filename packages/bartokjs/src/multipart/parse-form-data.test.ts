import { beforeEach, describe, expect, expectTypeOf, test } from "vitest";
import type { RoutesOf } from "../app.ts";
import { bartok, errorMap } from "../http.ts";
import type { BartokRequest, BaseContext } from "../request.ts";
import { json, text } from "../response.ts";
import { routeSchemas } from "../schema.ts";
import type { FileStorage } from "./file-storage.ts";
import { memoryStorage } from "./memory-storage.ts";
import { MultipartError } from "./multipart.ts";
import {
	collectFormData,
	FormDataLimitError,
	parseFormData,
	type FormDataOptions,
	type UploadHandler,
} from "./parse-form-data.ts";
import { StoredFile } from "./stored-file.ts";

const encoder = new TextEncoder();

// What the requests here were given to wait for, and what was reported to
// them, as a server does for the rejections of what it waits for.
const background: Promise<unknown>[] = [];
const reported: unknown[] = [];

async function settled(): Promise<void> {
	await Promise.all(background.splice(0));
}

beforeEach(() => {
	background.length = 0;
	reported.length = 0;
});

// As much of a request as the parser looks at, with its body in chunks.
function requestOf(
	contentType: string | null,
	body: Uint8Array,
	chunkSize = 11,
): BartokRequest {
	const headers = new Headers();
	if (contentType !== null) headers.set("content-type", contentType);

	return {
		method: "POST",
		path: "/",
		headers,
		stream: (async function* () {
			for (let i = 0; i < body.length; i += chunkSize) {
				yield body.subarray(i, i + chunkSize);
			}
		})(),
		text(maxSize: number) {
			return maxSize && body.length > maxSize
				? Promise.reject(new RangeError("Max size exceeded"))
				: Promise.resolve(new TextDecoder().decode(body));
		},
		waitUntil(promise: Promise<unknown>) {
			background.push(
				promise.catch((error: unknown) => void reported.push(error)),
			);
		},
	} as unknown as BartokRequest;
}

// A request with a form as the platform writes one.
async function requestWith(form: FormData): Promise<BartokRequest> {
	const response = new Response(form);
	return requestOf(
		response.headers.get("content-type"),
		new Uint8Array(await response.arrayBuffer()),
	);
}

const urlEncoded = (body: string) =>
	requestOf("application/x-www-form-urlencoded", encoder.encode(body));

// A storage in memory that takes a file as it comes, and gives a stored
// file for it.
function storage() {
	const objects = new Map<string, Uint8Array>();
	const removed: string[] = [];
	// How many chunks each file came in.
	const chunks = new Map<string, number>();

	const upload: UploadHandler = async (file) => {
		const key = `${file.name}/${file.filename}`;
		const parts: Uint8Array[] = [];
		for await (const chunk of file.stream) parts.push(chunk.slice());
		chunks.set(key, parts.length);

		const bytes = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
		let offset = 0;
		for (const part of parts) {
			bytes.set(part, offset);
			offset += part.length;
		}
		objects.set(key, bytes);

		return new StoredFile({
			name: file.filename,
			type: file.contentType,
			size: bytes.length,
			async *open(start, end) {
				yield await Promise.resolve(objects.get(key)!.subarray(start, end));
			},
			remove: () => {
				objects.delete(key);
				removed.push(key);
			},
		});
	};

	return { objects, removed, chunks, upload };
}

async function limitOf(reading: Promise<unknown>): Promise<string> {
	try {
		await reading;
	} catch (error) {
		if (error instanceof FormDataLimitError) {
			return `${error.limit} ${error.max}`;
		}
		throw error;
	}
	return "none";
}

describe("collectFormData", () => {
	test("an upload handler that returns while it still reads the file has that read fail, and the form is whole", async () => {
		const sent = new FormData();
		sent.set("doc", new File(["A".repeat(300)], "a.bin"));
		sent.set("csrf", "token");
		sent.set("note", "hello");
		const request = await requestWith(sent);
		// A network: each chunk comes a moment after it is asked for.
		const chunks = request.stream;
		(request as { stream: AsyncIterable<Uint8Array> }).stream =
			(async function* () {
				for await (const chunk of chunks) {
					await new Promise((resolve) => setTimeout(resolve, 1));
					yield chunk;
				}
			})();

		let got = 0;
		let failed: unknown;
		const { form } = await collectFormData(request, {
			async upload(file) {
				// Nothing waits for this.
				void (async () => {
					for await (const chunk of file.stream) got += chunk.length;
				})().catch((error: unknown) => {
					failed = error;
				});
				await new Promise((resolve) => setTimeout(resolve, 3));
				return "the key";
			},
		});
		await new Promise((resolve) => setTimeout(resolve, 10));

		// The fields after the file are there.
		expect([...form]).toEqual([
			["doc", "the key"],
			["csrf", "token"],
			["note", "hello"],
		]);
		// And the read did not end as if the file were whole.
		expect(got).toBeLessThan(300);
		expect(failed).toBeInstanceOf(TypeError);
	});

	test("reads a form with fields and files into a FormData", async () => {
		const sent = new FormData();
		sent.append("title", "A title");
		sent.append("empty", "");
		sent.append("tag", "one");
		sent.append("tag", "two");
		sent.append("cover", new File(["PNG"], "cover.png", { type: "image/png" }));
		sent.append("notes", new File(["plain"], "notes"));

		const { form } = await collectFormData(await requestWith(sent));

		expect(form).toBeInstanceOf(FormData);
		expect([...form.keys()]).toEqual([
			"title",
			"empty",
			"tag",
			"tag",
			"cover",
			"notes",
		]);
		expect(form.get("title")).toBe("A title");
		expect(form.get("empty")).toBe("");
		expect(form.getAll("tag")).toEqual(["one", "two"]);

		const cover = form.get("cover") as File;
		expect(cover).toBeInstanceOf(File);
		expect(cover).not.toBeInstanceOf(StoredFile);
		expect([cover.name, cover.type, cover.size]).toEqual([
			"cover.png",
			"image/png",
			3,
		]);
		expect(await cover.text()).toBe("PNG");
		expect((form.get("notes") as File).type).toBe("application/octet-stream");
	});

	test("reads what the platform's own reader reads", async () => {
		const sent = new FormData();
		sent.append("a", "1");
		sent.append("f", new File(["content"], "f.txt", { type: "text/x-f" }));
		sent.append("a", "şöyle");

		const response = new Response(sent);
		// eslint-disable-next-line @typescript-eslint/no-deprecated -- the reader of the platform is what ours is compared with
		const theirs = await response.clone().formData();
		const { form: ours } = await collectFormData(
			requestOf(
				response.headers.get("content-type"),
				new Uint8Array(await response.arrayBuffer()),
			),
		);

		const listed = async (form: FormData) => {
			const list = [];
			for (const [name, value] of form) {
				list.push(
					typeof value === "string"
						? [name, value]
						: [name, value.name, value.type, await value.text()],
				);
			}
			return list;
		};
		expect(await listed(ours)).toEqual(await listed(theirs));
	});

	test("reads a form that is not multipart", async () => {
		const { form } = await collectFormData(
			urlEncoded("title=A+title&tag=one&tag=two&empty=&q=%C5%9F%26"),
		);
		expect([...form]).toEqual([
			["title", "A title"],
			["tag", "one"],
			["tag", "two"],
			["empty", ""],
			["q", "ş&"],
		]);
	});

	test("a file input that was left empty is an empty file without a name", async () => {
		const { upload, objects } = storage();
		const body =
			'--b\r\nContent-Disposition: form-data; name="cover"; filename=""\r\nContent-Type: application/octet-stream\r\n\r\n\r\n--b--';
		const { form } = await collectFormData(
			requestOf("multipart/form-data; boundary=b", encoder.encode(body)),
			{ upload, maxFiles: 0 },
		);

		const cover = form.get("cover") as File;
		expect([cover.name, cover.size]).toEqual(["", 0]);
		// It is no upload.
		expect(objects.size).toBe(0);
	});

	// A browser sends a file without a name only for an input that was
	// left empty. A script can send one with content.
	describe("a file without a name that has content", () => {
		const part = (content: string) =>
			`--b\r\nContent-Disposition: form-data; name="cover"; filename=""\r\nContent-Type: text/x-mine\r\n\r\n${content}\r\n`;
		const sent = (...contents: string[]) =>
			encoder.encode(contents.map(part).join("") + "--b--");
		const type = "multipart/form-data; boundary=b";

		test.each([1, 7, 4096])(
			"is a file in the form, in chunks of %i",
			async (chunkSize) => {
				const content = "x".repeat(300);
				const { form } = await collectFormData(
					requestOf(type, sent(content), chunkSize),
				);

				const cover = form.get("cover") as File;
				expect([cover.name, cover.type]).toEqual(["", "text/x-mine"]);
				expect(await cover.text()).toBe(content);
			},
		);

		test("goes to the upload handler, as it comes", async () => {
			const { upload, objects, chunks } = storage();
			const content = "x".repeat(500);
			const { form } = await collectFormData(requestOf(type, sent(content)), {
				upload,
			});

			const cover = form.get("cover") as File;
			expect(cover).toBeInstanceOf(StoredFile);
			expect([cover.name, cover.size]).toEqual(["", 500]);
			expect(new TextDecoder().decode(objects.get("cover/"))).toBe(content);
			expect(chunks.get("cover/")).toBeGreaterThan(1);
		});

		test("can be read whole by the handler, under the limit of a file", async () => {
			const read: string[] = [];
			const handler: UploadHandler = async (file) => {
				read.push(await file.text(0));
				return undefined;
			};

			await collectFormData(requestOf(type, sent("abc".repeat(50))), {
				upload: handler,
			});
			expect(read).toEqual(["abc".repeat(50)]);

			expect(
				await limitOf(
					collectFormData(requestOf(type, sent("x".repeat(100))), {
						upload: handler,
						maxFileSize: 50,
					}),
				),
			).toBe("maxFileSize 50");
		});

		test("counts as a file before it is read", async () => {
			let calls = 0;
			expect(
				await limitOf(
					collectFormData(requestOf(type, sent("one", "two", "three")), {
						maxFiles: 2,
						upload() {
							calls++;
							return undefined;
						},
					}),
				),
			).toBe("maxFiles 2");
			expect(calls).toBe(2);

			// One that is empty is no file, however many there are.
			const { form } = await collectFormData(
				requestOf(type, sent("", "one", "", "two", "")),
				{ maxFiles: 2 },
			);
			expect((form.getAll("cover") as File[]).map((file) => file.size)).toEqual(
				[0, 3, 0, 3, 0],
			);
		});

		test("is held to the largest size of a file", async () => {
			expect(
				await limitOf(
					collectFormData(requestOf(type, sent("x".repeat(100))), {
						maxFileSize: 50,
					}),
				),
			).toBe("maxFileSize 50");

			const { upload } = storage();
			expect(
				await limitOf(
					collectFormData(requestOf(type, sent("x".repeat(100))), {
						maxFileSize: 50,
						upload,
					}),
				),
			).toBe("maxFileSize 50");
		});
	});

	describe("with an upload handler", () => {
		test("a file goes to the handler as it comes, and what it returns is in the form", async () => {
			const { upload, objects, chunks } = storage();
			const content = "x".repeat(500);
			const sent = new FormData();
			sent.append("project", "42");
			sent.append("cover", new File([content], "cover.png"));

			const { form } = await collectFormData(await requestWith(sent), {
				upload,
			});

			const cover = form.get("cover") as File as StoredFile;
			expect(cover).toBeInstanceOf(StoredFile);
			expect(cover).toBeInstanceOf(File);
			expect([cover.name, cover.size]).toEqual(["cover.png", 500]);
			expect(await cover.text()).toBe(content);
			expect(await cover.slice(-3).text()).toBe("xxx");
			expect(objects.has("cover/cover.png")).toBe(true);
			// It was not collected first: the request came in chunks of 11.
			expect(chunks.get("cover/cover.png")).toBeGreaterThan(40);
		});

		test("the handler has the form so far", async () => {
			const seen: unknown[] = [];
			const sent = new FormData();
			sent.append("token", "secret");
			sent.append("first", new File(["1"], "one.txt"));
			sent.append("between", "x");
			sent.append("second", new File(["2"], "two.txt"));

			const { form } = await collectFormData(await requestWith(sent), {
				upload: async (file, soFar) => {
					seen.push([file.name, file.filename, [...soFar.keys()]]);
					return `stored:${await file.text(10)}`;
				},
			});

			expect(seen).toEqual([
				["first", "one.txt", ["token"]],
				["second", "two.txt", ["token", "first", "between"]],
			]);
			// A string is what the form has then.
			expect(form.get("first")).toBe("stored:1");
			expect(form.get("second")).toBe("stored:2");
		});

		test("a file that the handler returns nothing for is left out, unread", async () => {
			const sent = new FormData();
			sent.append("wanted", new File(["yes"], "a.txt"));
			sent.append("unwanted", new File(["x".repeat(5000)], "b.txt"));
			sent.append("after", "still read");

			const { form } = await collectFormData(await requestWith(sent), {
				// Larger than the limit, which holds for what is read alone.
				maxFileSize: 100,
				upload: async (file) =>
					file.name === "wanted"
						? new File([await file.bytes(0)], file.filename)
						: undefined,
			});

			expect([...form.keys()]).toEqual(["wanted", "after"]);
			expect(form.get("after")).toBe("still read");
		});

		test("what the handler throws is thrown", async () => {
			const sent = new FormData();
			sent.append("file", new File(["x"], "a.txt"));

			await expect(
				collectFormData(await requestWith(sent), {
					upload: () => {
						throw new Error("the disk is full");
					},
				}),
			).rejects.toThrow("the disk is full");
		});
	});

	describe("refuses a form over a limit", () => {
		const form = () => {
			const sent = new FormData();
			sent.append("a", "x".repeat(40));
			sent.append("b", "x".repeat(40));
			sent.append("one", new File(["y".repeat(300)], "one.bin"));
			sent.append("two", new File(["y".repeat(200)], "two.bin"));
			return requestWith(sent);
		};

		test.each<[FormDataOptions, string]>([
			[{}, "none"],
			[{ maxFileSize: 300 }, "none"],
			[{ maxFileSize: 299 }, "maxFileSize 299"],
			[{ maxFiles: 2 }, "none"],
			[{ maxFiles: 1 }, "maxFiles 1"],
			[{ maxFieldSize: 40 }, "none"],
			[{ maxFieldSize: 39 }, "maxFieldSize 39"],
			// The values of the fields are 80 bytes, the names of the fields
			// 2, and the names of the files with those of their fields 20.
			[{ maxFieldsSize: 102 }, "none"],
			[{ maxFieldsSize: 101 }, "maxFieldsSize 101"],
			[{ maxParts: 4 }, "none"],
			[{ maxParts: 3 }, "maxParts 3"],
			[
				{
					maxFileSize: 0,
					maxFiles: 0,
					maxFieldSize: 0,
					maxFieldsSize: 0,
					maxParts: 0,
				},
				"none",
			],
		])("%j: %s", async (options, expected) => {
			expect(await limitOf(collectFormData(await form(), options))).toBe(
				expected,
			);
			// And the same when the files go to a handler.
			expect(
				await limitOf(
					collectFormData(await form(), {
						...options,
						upload: storage().upload,
					}),
				),
			).toBe(expected);
		});

		test("for the names, which are kept as the values are", async () => {
			const part = (disposition: string) =>
				`--b\r\nContent-Disposition: form-data; ${disposition}\r\n\r\n\r\n`;
			const sent = (parts: string) =>
				requestOf(
					"multipart/form-data; boundary=b",
					encoder.encode(`${parts}--b--\r\n`),
					65536,
				);
			const long = "n".repeat(8000);

			// 1,024 of each, the most parts that the default takes, with
			// 8 MB of names: fields without values, files that were left
			// empty, and files, which are not that many unless it is asked
			// for.
			const cases: [string, FormDataOptions][] = [
				[`name="${long}"`, {}],
				[`name="${long}"; filename=""`, {}],
				[`name="${long}"; filename="a"`, { maxFiles: 0 }],
				[`name="f"; filename="${long}"`, { maxFiles: 0 }],
				// Also where the handler takes none of them.
				[
					`name="f"; filename="${long}"`,
					{ maxFiles: 0, upload: () => undefined },
				],
			];
			for (const [disposition, options] of cases) {
				const parts = part(disposition).repeat(1024);
				expect(await limitOf(collectFormData(sent(parts), options))).toBe(
					"maxFieldsSize 1048576",
				);
				expect(
					await limitOf(
						collectFormData(sent(parts), { ...options, maxFieldsSize: 0 }),
					),
				).toBe("none");
			}

			// To the byte: a name of 8,000 and a value of 10.
			const one = `--b\r\nContent-Disposition: form-data; name="${long}"\r\n\r\n0123456789\r\n`;
			expect(
				await limitOf(collectFormData(sent(one), { maxFieldsSize: 8010 })),
			).toBe("none");
			expect(
				await limitOf(collectFormData(sent(one), { maxFieldsSize: 8009 })),
			).toBe("maxFieldsSize 8009");
		});

		test("for a file, while the handler reads it", async () => {
			let read = 0;
			const reading = collectFormData(await form(), {
				maxFileSize: 100,
				upload: async (file) => {
					for await (const chunk of file.stream) read += chunk.length;
					return "stored";
				},
			});

			expect(await limitOf(reading)).toBe("maxFileSize 100");
			// It stopped where the limit was passed, not at the file's end.
			expect(read).toBeLessThan(120);
		});

		test("the stricter of the handler's limit and the form's holds", async () => {
			const tooLarge = (max: number, maxFileSize: number) =>
				form().then((request) =>
					collectFormData(request, {
						maxFileSize,
						upload: async (file) => String((await file.bytes(max)).length),
					}).then(
						() => "read",
						(error: unknown) => (error as Error).name,
					),
				);

			expect(await tooLarge(1000, 1000)).toBe("read");
			expect(await tooLarge(1000, 250)).toBe("FormDataLimitError");
			expect(await tooLarge(250, 1000)).toBe("RangeError");
			expect(await tooLarge(0, 250)).toBe("FormDataLimitError");
			expect(await tooLarge(250, 0)).toBe("RangeError");
		});

		test("for a form that is not multipart", async () => {
			const body = `a=${"x".repeat(50)}&b=1&c=2`;
			expect(await limitOf(collectFormData(urlEncoded(body)))).toBe("none");
			expect(
				await limitOf(collectFormData(urlEncoded(body), { maxSize: 60 })),
			).toBe("none");
			expect(
				await limitOf(collectFormData(urlEncoded(body), { maxSize: 59 })),
			).toBe("maxSize 59");
			expect(
				await limitOf(
					collectFormData(urlEncoded(`a=${"x".repeat(1024 * 1024)}`)),
				),
			).toBe("maxSize 1048576");

			// The limits of a field have nothing to hold: it is read whole.
			expect(
				await limitOf(
					collectFormData(urlEncoded(body), {
						maxFieldSize: 1,
						maxFieldsSize: 1,
					}),
				),
			).toBe("none");
		});

		test("for the pairs of a form that is not multipart", async () => {
			const limit = (body: string, maxParts?: number) =>
				limitOf(collectFormData(urlEncoded(body), { maxParts }));

			expect(await limit("a=1&b=2&c=3", 3)).toBe("none");
			expect(await limit("a=1&b=2&c=3", 2)).toBe("maxParts 2");
			expect(await limit("a&b&c", 2)).toBe("maxParts 2");
			expect(await limit("=&=&=", 2)).toBe("maxParts 2");
			expect(await limit("a=1&b=2&c=3", 0)).toBe("none");

			// What has nothing in it is no pair, as it is none in the form.
			expect(await limit("&&a=1&&&b=2&&", 2)).toBe("none");
			expect(await limit("", 1)).toBe("none");
			expect(await limit("&".repeat(5000), 1)).toBe("none");

			// The default.
			expect(await limit("a&".repeat(1024))).toBe("none");
			expect(await limit("a&".repeat(1025))).toBe("maxParts 1024");
		});

		// On Node 24 and 26, `URLSearchParams` takes seconds for a megabyte
		// of pairs without a `=`.
		test("a body of pairs without a value is refused before it is parsed", async () => {
			const started = performance.now();
			expect(
				await limitOf(collectFormData(urlEncoded("a&".repeat(524_288)))),
			).toBe("maxParts 1024");
			expect(performance.now() - started).toBeLessThan(1000);
		});

		test("for the whole body, wherever it passes the limit", async () => {
			const size = async () => {
				let total = 0;
				for await (const chunk of (await form()).stream) total += chunk.length;
				return total;
			};
			const whole = await size();

			for (const upload of [undefined, storage().upload]) {
				const over = async (maxSize: number) =>
					limitOf(collectFormData(await form(), { maxSize, upload }));

				expect(await over(whole)).toBe("none");
				// At the end, in a field, and in a file.
				expect(await over(whole - 1)).toBe(`maxSize ${whole - 1}`);
				expect(await over(100)).toBe("maxSize 100");
				expect(await over(500)).toBe("maxSize 500");
			}
		});

		test("what was stored is removed when the whole is over its limit", async () => {
			const { upload, objects, removed } = storage();
			expect(
				await limitOf(collectFormData(await form(), { maxSize: 800, upload })),
			).toBe("maxSize 800");
			expect(removed).toEqual(["one/one.bin"]);
			expect(objects.size).toBe(0);
		});

		test("for the headers of a part", async () => {
			const body = `--b\r\nContent-Disposition: form-data; name="a"\r\nX-Long: ${"x".repeat(9000)}\r\n\r\n\r\n--b--`;
			expect(
				await limitOf(
					collectFormData(
						requestOf("multipart/form-data; boundary=b", encoder.encode(body)),
					),
				),
			).toBe("maxHeaderSize 8192");
		});
	});

	describe("when a form fails after files were stored", () => {
		test("what was stored is removed", async () => {
			const { upload, objects, removed } = storage();
			const sent = new FormData();
			sent.append("one", new File(["1"], "one.txt"));
			sent.append("two", new File(["2"], "two.txt"));
			sent.append("three", new File(["x".repeat(500)], "three.txt"));

			expect(
				await limitOf(
					collectFormData(await requestWith(sent), {
						upload,
						maxFileSize: 100,
					}),
				),
			).toBe("maxFileSize 100");
			expect(removed).toEqual(["one/one.txt", "two/two.txt"]);
			expect(objects.size).toBe(0);
		});

		test("also when the body ends early", async () => {
			const { upload, removed } = storage();
			const sent = new FormData();
			sent.append("one", new File(["1"], "one.txt"));
			sent.append("two", new File(["x".repeat(200)], "two.txt"));
			const response = new Response(sent);
			const bytes = new Uint8Array(await response.arrayBuffer());

			const reading = collectFormData(
				requestOf(
					response.headers.get("content-type"),
					bytes.subarray(0, bytes.length - 80),
				),
				{ upload },
			);

			await expect(reading).rejects.toMatchObject({ code: "truncated" });
			expect(removed).toEqual(["one/one.txt"]);
		});

		test("a file that its upload handler kept is left", async () => {
			const { upload, objects, removed } = storage();
			const sent = new FormData();
			sent.append("kept", new File(["1"], "kept.txt"));
			sent.append("other", new File(["2"], "other.txt"));
			sent.append("field", "x".repeat(100));

			await expect(
				limitOf(
					collectFormData(await requestWith(sent), {
						maxFieldSize: 10,
						async upload(file, form) {
							const stored = (await upload(file, form)) as StoredFile;
							if (file.name === "kept") await stored.keep();
							return stored;
						},
					}),
				),
			).resolves.toBe("maxFieldSize 10");
			await settled();

			expect(removed).toEqual(["other/other.txt"]);
			expect([...objects.keys()]).toEqual(["kept/kept.txt"]);
		});

		test("a file without a way to remove it, and a string, are left", async () => {
			const sent = new FormData();
			sent.append("one", new File(["1"], "one.txt"));
			sent.append("two", new File(["2"], "two.txt"));
			sent.append("three", new File(["3"], "three.txt"));
			let calls = 0;

			await expect(
				collectFormData(await requestWith(sent), {
					upload: (file) => {
						calls++;
						if (file.name === "one") return "a key";
						if (file.name === "two") return new File(["2"], "two.txt");
						throw new Error("failed");
					},
				}),
			).rejects.toThrow("failed");
			expect(calls).toBe(3);
		});
	});

	describe("cleanup()", () => {
		const three = () => {
			const sent = new FormData();
			sent.append("title", "A title");
			sent.append("one", new File(["1"], "one.txt"));
			sent.append("two", new File(["2"], "two.txt"));
			sent.append("three", new File(["3"], "three.txt"));
			return requestWith(sent);
		};

		test("removes the stored files that were not kept, once", async () => {
			const { upload, objects, removed } = storage();
			const { form, cleanup } = await collectFormData(await three(), {
				upload,
			});

			await (form.get("two") as File as StoredFile).keep();
			expect(removed).toEqual([]);

			await cleanup();
			expect(removed).toEqual(["one/one.txt", "three/three.txt"]);
			expect([...objects.keys()]).toEqual(["two/two.txt"]);

			await cleanup();
			expect(removed).toEqual(["one/one.txt", "three/three.txt"]);
		});

		test("has nothing to do for files in memory, strings, and a form that is not multipart", async () => {
			const memory = await collectFormData(await three());
			await memory.cleanup();
			expect(await (memory.form.get("one") as File).text()).toBe("1");

			const keys = await collectFormData(await three(), {
				upload: (file) => `key:${file.filename}`,
			});
			await keys.cleanup();
			expect(keys.form.get("one")).toBe("key:one.txt");

			await (await collectFormData(urlEncoded("a=1"))).cleanup();
		});

		const failing =
			(...names: string[]): UploadHandler =>
			(file) =>
				new StoredFile({
					name: file.filename,
					size: 0,
					open: async function* () {},
					remove: () => {
						removed.push(file.name);
						if (names.includes(file.name)) {
							throw new Error(`cannot remove ${file.name}`);
						}
					},
				});
		const removed: string[] = [];

		test("tries them all, and throws what a removal threw", async () => {
			removed.length = 0;
			const one = await collectFormData(await three(), {
				upload: failing("one"),
			});
			await expect(one.cleanup()).rejects.toThrow("cannot remove one");
			expect(removed).toEqual(["one", "two", "three"]);

			removed.length = 0;
			const two = await collectFormData(await three(), {
				upload: failing("one", "three"),
			});
			const error: unknown = await two.cleanup().catch((e: unknown) => e);
			expect(error).toBeInstanceOf(AggregateError);
			expect(
				(error as AggregateError).errors.map((e: Error) => e.message),
			).toEqual(["cannot remove one", "cannot remove three"]);
			expect(removed).toEqual(["one", "two", "three"]);
		});

		test("a removal that fails while the form does is not what is thrown", async () => {
			removed.length = 0;
			const sent = new FormData();
			sent.append("one", new File(["1"], "one.txt"));
			sent.append("two", new File(["2"], "two.txt"));
			sent.append("field", "x".repeat(100));

			expect(
				await limitOf(
					collectFormData(await requestWith(sent), {
						upload: failing("one"),
						maxFieldSize: 10,
					}),
				),
			).toBe("maxFieldSize 10");

			// It is reported where the request reports what it waits for.
			expect(background).toHaveLength(1);
			await settled();
			expect(removed).toEqual(["one", "two"]);
			expect(reported).toEqual([new Error("cannot remove one")]);
		});

		test("the error of the form does not wait for the removals", async () => {
			let release = () => {};
			const held = new Promise<void>((resolve) => (release = resolve));
			let done = false;
			const sent = new FormData();
			sent.append("one", new File(["1"], "one.txt"));
			sent.append("field", "x".repeat(100));

			// It is thrown while the removal is still held.
			expect(
				await limitOf(
					collectFormData(await requestWith(sent), {
						maxFieldSize: 10,
						upload: (file) =>
							new StoredFile({
								name: file.filename,
								size: 0,
								open: async function* () {},
								remove: async () => {
									await held;
									done = true;
								},
							}),
					}),
				),
			).toBe("maxFieldSize 10");
			expect(done).toBe(false);

			release();
			await settled();
			expect(done).toBe(true);
			expect(reported).toEqual([]);
		});

		test("nothing is given to wait for when nothing was stored", async () => {
			const sent = new FormData();
			sent.append("field", "x".repeat(100));
			expect(
				await limitOf(
					collectFormData(await requestWith(sent), { maxFieldSize: 10 }),
				),
			).toBe("maxFieldSize 10");
			expect(background).toHaveLength(0);
		});
	});

	describe("refuses what is not a form", () => {
		test.each([null, "application/json", "text/plain", "multipart/form-data"])(
			"the content type %j",
			async (contentType) => {
				const reading = collectFormData(
					requestOf(contentType, encoder.encode("{}")),
				);
				await expect(reading).rejects.toBeInstanceOf(MultipartError);
				await expect(reading).rejects.toMatchObject({ code: "contentType" });
			},
		);

		test("a part without a name", async () => {
			const reading = collectFormData(
				requestOf(
					"multipart/form-data; boundary=b",
					encoder.encode("--b\r\n\r\nvalue\r\n--b--"),
				),
			);
			await expect(reading).rejects.toMatchObject({ code: "malformed" });
		});
	});
});

describe("parseFormData", () => {
	const ctxOf = (request: BartokRequest): BaseContext => ({ request });

	async function run(
		request: BartokRequest,
		options?: FormDataOptions,
	): Promise<[status: number, body?: unknown]> {
		const handler = bartok()
			.route("", "/", parseFormData(options), (ctx) =>
				json({ entries: [...ctx.body].map(([n, v]) => [n, String(v)]) }),
			)
			.createHandler();
		const response = await handler(ctxOf(request));
		return typeof response.body === "string"
			? [response.status, JSON.parse(response.body)]
			: [response.status];
	}

	test("puts the form in the context as body", async () => {
		expect(await run(urlEncoded("a=1&b=2"))).toEqual([
			200,
			{
				entries: [
					["a", "1"],
					["b", "2"],
				],
			},
		]);

		const sent = new FormData();
		sent.append("a", "1");
		sent.append("f", new File(["x"], "f.txt"));
		expect(await run(await requestWith(sent))).toEqual([
			200,
			{
				entries: [
					["a", "1"],
					["f", "[object File]"],
				],
			},
		]);
	});

	test("the body is a FormData in the types", () => {
		bartok().post("/", parseFormData(), (ctx) => {
			expectTypeOf(ctx.body).toEqualTypeOf<FormData>();
			return json(null);
		});
	});

	test("answers what is not a form with a 415", async () => {
		expect(
			await run(requestOf("application/json", encoder.encode("{}"))),
		).toEqual([415]);
	});

	test("answers a form that is not whole with a 400", async () => {
		const request = () =>
			requestOf(
				"multipart/form-data; boundary=b",
				encoder.encode(
					'--b\r\nContent-Disposition: form-data; name="a"\r\n\r\nx',
				),
			);
		expect(await run(request())).toEqual([400]);
	});

	test("answers a form over a limit with a 413", async () => {
		expect(await run(urlEncoded("a=1&b=2&c=3"), { maxSize: 10 })).toEqual([
			413,
		]);
	});

	test("an error map says what these look like, and is told which", async () => {
		const handler = bartok()
			.use(
				errorMap({
					payloadTooLarge: (details) =>
						text(`over ${details.limit} of ${details.maxSize}`, {
							status: 413,
						}),
					invalidFormData: (details) => text(details.reason, { status: 400 }),
					unsupportedMediaType: (details) =>
						text(details.accepted.join(", "), { status: 415 }),
				}),
			)
			.route("", "/", parseFormData({ maxSize: 20 }), () => json(null))
			.createHandler();

		const answer = async (request: BartokRequest) => {
			const response = await handler(ctxOf(request));
			return [response.status, response.body];
		};

		expect(await answer(urlEncoded("a=1&b=2&c=3&d=4&e=5&f=6"))).toEqual([
			413,
			"over maxSize of 20",
		]);
		expect(
			await answer(
				requestOf(
					"multipart/form-data; boundary=b",
					encoder.encode("--b\r\n\r\nx\r\n--b--"),
				),
			),
		).toEqual([400, "malformed"]);
		expect(await answer(requestOf("text/plain", encoder.encode("x")))).toEqual([
			415,
			"multipart/form-data, application/x-www-form-urlencoded",
		]);
	});

	describe("with the content types that it takes", () => {
		const URL_ENCODED = "application/x-www-form-urlencoded";
		const MULTIPART = "multipart/form-data";
		const multipart = () => {
			const sent = new FormData();
			sent.append("a", "1");
			return requestWith(sent);
		};
		const one = [200, { entries: [["a", "1"]] }];

		test("takes a form of such a type, and answers one of the other with a 415", async () => {
			expect(
				await run(urlEncoded("a=1"), { contentTypes: [URL_ENCODED] }),
			).toEqual(one);
			expect(
				await run(await multipart(), { contentTypes: [URL_ENCODED] }),
			).toEqual([415]);

			expect(
				await run(await multipart(), { contentTypes: [MULTIPART] }),
			).toEqual(one);
			expect(
				await run(urlEncoded("a=1"), { contentTypes: [MULTIPART] }),
			).toEqual([415]);

			// Both, as without the option.
			const both = { contentTypes: [MULTIPART, URL_ENCODED] } as const;
			expect(await run(urlEncoded("a=1"), both)).toEqual(one);
			expect(await run(await multipart(), both)).toEqual(one);
		});

		test("the 415 names the type that is taken", async () => {
			const handler = bartok()
				.use(
					errorMap({
						unsupportedMediaType: (details) =>
							text(details.accepted.join(", "), { status: 415 }),
					}),
				)
				.route("", "/", parseFormData({ contentTypes: [URL_ENCODED] }), () =>
					json(null),
				)
				.createHandler();
			const response = await handler(ctxOf(await multipart()));
			expect([response.status, response.body]).toEqual([415, URL_ENCODED]);
		});

		test("the route's meta and its type have that type alone", () => {
			const app = bartok()
				.post("/plain", parseFormData({ contentTypes: [URL_ENCODED] }), () =>
					json(null),
				)
				.post("/files", parseFormData({ contentTypes: [MULTIPART] }), () =>
					json(null),
				)
				.post("/both", parseFormData(), () => json(null));
			const types: Record<string, string[]> = {};
			// A hook sees the routes after it.
			bartok()
				.onRoutesResolved(({ routes }) => {
					for (const route of routes) {
						types[route.pattern] = Object.keys(
							routeSchemas.get(route).bodyTypes ?? {},
						);
					}
				})
				.use(app)
				.createHandler();
			expect(types).toEqual({
				"/plain": [URL_ENCODED],
				"/files": [MULTIPART],
				"/both": [MULTIPART, URL_ENCODED],
			});

			type Takes<Pattern> = Extract<
				RoutesOf<typeof app>,
				{ pattern: Pattern }
			>["takes"];
			expectTypeOf<Takes<"/plain">>().toEqualTypeOf<{
				body: { "application/x-www-form-urlencoded": URLSearchParams };
			}>();
			expectTypeOf<Takes<"/files">>().toEqualTypeOf<{
				body: { "multipart/form-data": FormData };
			}>();
			expectTypeOf<Takes<"/both">>().toEqualTypeOf<{
				body: {
					"multipart/form-data": FormData;
					"application/x-www-form-urlencoded": URLSearchParams;
				};
			}>();
		});

		test("collectFormData refuses a form of the other type as what is no form", async () => {
			await expect(
				collectFormData(await multipart(), { contentTypes: [URL_ENCODED] }),
			).rejects.toMatchObject({ code: "contentType" });
			await expect(
				collectFormData(urlEncoded("a=1"), { contentTypes: [MULTIPART] }),
			).rejects.toMatchObject({ code: "contentType" });
		});

		test("refuses none, another type, and files for a form that has none", () => {
			expect(() => parseFormData({ contentTypes: [] })).toThrow(
				"`contentTypes` is empty",
			);
			expect(() =>
				// @ts-expect-error No content type of a form.
				parseFormData({ contentTypes: ["application/json"] }),
			).toThrow('"application/json" is not a form\'s content type');
			for (const options of [
				{ files: ["cover"] },
				{ upload: () => undefined },
				{ storage: memoryStorage(), files: ["cover"] },
			]) {
				expect(() =>
					parseFormData({ contentTypes: [URL_ENCODED], ...options }),
				).toThrow("require `multipart/form-data` in `contentTypes`");
			}
		});
	});

	describe("a stored file is temporary", () => {
		const sent = () => {
			const form = new FormData();
			form.append("cover", new File(["PNG"], "cover.png"));
			form.append("unexpected", new File(["x"], "x.bin"));
			return requestWith(form);
		};

		test("it is there for the handler, and removed after it unless it was kept", async () => {
			const { upload, objects, removed } = storage();
			let seen: string[] = [];
			const handler = bartok()
				.route("", "/", parseFormData({ upload }), async ({ body }) => {
					seen = [...objects.keys()];
					// The handler knows of the one field alone.
					await (body.get("cover") as File as StoredFile).keep();
					return json(null);
				})
				.createHandler();

			const response = await handler(ctxOf(await sent()));
			expect(response.status).toBe(200);
			expect(seen).toEqual(["cover/cover.png", "unexpected/x.bin"]);
			expect(removed).toEqual(["unexpected/x.bin"]);
			expect([...objects.keys()]).toEqual(["cover/cover.png"]);
		});

		test("also when a later hook answers instead, and when the handler throws", async () => {
			const refused = storage();
			const refusing = bartok()
				.route(
					"",
					"/",
					parseFormData({ upload: refused.upload }).derive("valid", () =>
						text("refused", { status: 422 }),
					),
					() => json(null),
				)
				.createHandler();

			expect((await refusing(ctxOf(await sent()))).status).toBe(422);
			expect(refused.objects.size).toBe(0);
			expect(refused.removed).toHaveLength(2);

			const thrown = storage();
			const throwing = bartok()
				.route("", "/", parseFormData({ upload: thrown.upload }), () => {
					throw new Error("the handler failed");
				})
				.createHandler({ onUnhandledError: () => {} });

			expect((await throwing(ctxOf(await sent()))).status).toBe(500);
			expect(thrown.objects.size).toBe(0);
		});

		test("a removal that fails is reported, and the response stays", async () => {
			const handler = bartok()
				.route(
					"",
					"/",
					parseFormData({
						upload: (file) =>
							new StoredFile({
								name: file.filename,
								size: 0,
								open: async function* () {},
								remove: () => {
									throw new Error("cannot remove");
								},
							}),
					}),
					() => json("done"),
				)
				.createHandler();

			const response = await handler(ctxOf(await sent()));
			expect(response.status).toBe(200);

			// Where the request reports what it waits for.
			await settled();
			expect(reported).toHaveLength(1);
			expect(reported[0]).toBeInstanceOf(AggregateError);
		});

		test("the response does not wait for the removals", async () => {
			let release = () => {};
			const held = new Promise<void>((resolve) => (release = resolve));
			let done = 0;
			const handler = bartok()
				.route(
					"",
					"/",
					parseFormData({
						upload: (file) =>
							new StoredFile({
								name: file.filename,
								size: 0,
								open: async function* () {},
								remove: async () => {
									await held;
									done++;
								},
							}),
					}),
					() => json("done"),
				)
				.createHandler();

			const response = await handler(ctxOf(await sent()));
			expect(response.status).toBe(200);
			expect(done).toBe(0);
			expect(background).toHaveLength(1);

			release();
			await settled();
			expect(done).toBe(2);
		});

		test("nothing is given to wait for without an upload handler", async () => {
			const handler = bartok()
				.route("", "/", parseFormData(), () => json("done"))
				.createHandler();

			expect((await handler(ctxOf(await sent()))).status).toBe(200);
			expect(background).toHaveLength(0);
		});
	});

	test("what an upload handler throws is not answered here", async () => {
		const sent = new FormData();
		sent.append("f", new File(["x"], "f.txt"));
		const unhandled: unknown[] = [];
		const handler = bartok()
			.route(
				"",
				"/",
				parseFormData({
					upload: () => {
						throw new Error("the disk is full");
					},
				}),
				() => json(null),
			)
			.createHandler({ onUnhandledError: (error) => unhandled.push(error) });

		const response = await handler(ctxOf(await requestWith(sent)));
		expect(response.status).toBe(500);
		expect(unhandled).toEqual([new Error("the disk is full")]);
	});
});

// A file input that was left empty, as a browser sends it. The platform's
// own writer leaves the file name out for it on Node, which makes a field
// of it.
const EMPTY_INPUT = (name: string) =>
	`--b\r\ncontent-disposition: form-data; name="${name}"; filename=""\r\ncontent-type: application/octet-stream\r\n\r\n\r\n`;

const emptyInput = (name: string) =>
	requestOf(
		"multipart/form-data; boundary=b",
		encoder.encode(EMPTY_INPUT(name) + "--b--\r\n"),
	);

describe("with a storage", () => {
	const ctxOf = (request: BartokRequest): BaseContext => ({ request });

	const sent = () => {
		const form = new FormData();
		form.append("title", "A title");
		form.append("cover", new File(["PNG".repeat(100)], "cover.png"));
		form.append(
			"notes",
			new File(["typed"], "notes.md", { type: "text/x-md" }),
		);
		return form;
	};

	test("a file goes to the storage as it comes, and the form has what the storage gives", async () => {
		const storage = memoryStorage();
		let chunks = 0;
		const counting: FileStorage = {
			...storage,
			store: (content, info) =>
				storage.store(
					(async function* () {
						for await (const chunk of content) {
							chunks++;
							yield chunk;
						}
					})(),
					info,
				),
		};

		const { form, cleanup } = await collectFormData(await requestWith(sent()), {
			files: ["cover", "notes"],
			storage: counting,
		});

		expect(form.get("title")).toBe("A title");
		const cover = StoredFile.from(form.get("cover"));
		expect([cover.name, cover.size, cover.kept]).toEqual([
			"cover.png",
			300,
			false,
		]);
		expect(await cover.text()).toBe("PNG".repeat(100));
		// Not collected first: the request came in chunks of 11.
		expect(chunks).toBeGreaterThan(25);
		expect(storage.temporary.has(cover.key)).toBe(true);

		// The type is what a file in memory has: what was said, or text.
		const inMemory = (await collectFormData(await requestWith(sent()))).form;
		expect(cover.type).toBe((inMemory.get("cover") as File).type);
		expect(StoredFile.from(form.get("notes")).type).toBe("text/x-md");

		await cover.keep();
		await cleanup();
		expect([...storage.kept.keys()]).toEqual([cover.key]);
		expect(storage.temporary.size).toBe(0);
	});

	test("a file over the limit is refused as it is without one, and nothing is left of it", async () => {
		const storage = memoryStorage();
		const form = new FormData();
		form.append("small", new File(["x"], "small.txt"));
		form.append("large", new File(["x".repeat(101)], "large.txt"));

		expect(
			await limitOf(
				collectFormData(await requestWith(form), {
					files: ["small", "large"],
					storage,
					maxFileSize: 100,
				}),
			),
		).toBe("maxFileSize 100");

		await settled();
		expect(storage.temporary.size).toBe(0);
		expect(reported).toEqual([]);
	});

	test("what the storage throws is thrown, and the files before it are removed", async () => {
		const storage = memoryStorage();
		const full = new Error("The disk is full");
		let calls = 0;
		const failing: FileStorage = {
			...storage,
			store: (content, info) =>
				++calls === 2 ? Promise.reject(full) : storage.store(content, info),
		};

		await expect(
			collectFormData(await requestWith(sent()), {
				files: ["cover", "notes"],
				storage: failing,
			}),
		).rejects.toBe(full);

		await settled();
		expect(storage.temporary.size).toBe(0);
	});

	test("an empty file input is an empty file in memory, and not stored", async () => {
		const storage = memoryStorage();

		const collected = await collectFormData(emptyInput("cover"), {
			files: ["cover"],
			storage,
		});

		const cover = collected.form.get("cover") as File;
		expect(cover).not.toBeInstanceOf(StoredFile);
		expect([cover.name, cover.size]).toEqual(["", 0]);
		expect(storage.temporary.size).toBe(0);
	});

	test("it is given in place of an upload handler, and not with one", async () => {
		const both = {
			files: ["cover"],
			storage: memoryStorage(),
			upload: () => undefined,
		};
		await expect(
			collectFormData(await requestWith(sent()), both),
		).rejects.toThrow(/`storage` and `upload` cannot be used together/);
		// The plugin says so when it is made.
		expect(() => parseFormData(both)).toThrow(TypeError);
	});

	test("it is given with the fields that may have files, and not without", async () => {
		const storage = memoryStorage();
		await expect(
			collectFormData(await requestWith(sent()), { storage }),
		).rejects.toThrow(/`storage` requires `files`/);
		expect(() => parseFormData({ storage })).toThrow(TypeError);
		expect(storage.temporary.size).toBe(0);

		// No field is a list too, and an upload handler needs none.
		const none = await collectFormData(await requestWith(sent()), {
			files: [],
			storage,
		});
		expect(none.form.has("cover")).toBe(false);
		expect(storage.temporary.size).toBe(0);
		expect(() => parseFormData({ upload: () => undefined })).not.toThrow();
	});

	test("the plugin removes what the handler did not keep", async () => {
		const storage = memoryStorage();
		let coverKey = "";
		const handler = bartok()
			.route(
				"",
				"/",
				parseFormData({ files: ["cover", "notes"], storage }),
				async ({ body }) => {
					expect(storage.temporary.size).toBe(2);
					const cover = StoredFile.from(body.get("cover"));
					await cover.keep();
					coverKey = cover.key;
					return json(null);
				},
			)
			.createHandler();

		const response = await handler(ctxOf(await requestWith(sent())));
		await settled();

		expect(response.status).toBe(200);
		expect([...storage.kept.keys()]).toEqual([coverKey]);
		expect(storage.temporary.size).toBe(0);
		expect(await (await storage.get(coverKey))!.text()).toBe("PNG".repeat(100));
	});

	test("the plugin answers 413 for a file over the limit, with nothing left", async () => {
		const storage = memoryStorage();
		const handler = bartok()
			.route(
				"",
				"/",
				parseFormData({ files: ["cover", "notes"], storage, maxFileSize: 10 }),
				() => json(null),
			)
			.createHandler();

		const response = await handler(ctxOf(await requestWith(sent())));
		await settled();

		expect(response.status).toBe(413);
		expect(storage.temporary.size).toBe(0);
	});
});

describe("with the fields that may have files", () => {
	const sent = () => {
		const form = new FormData();
		form.append("title", "A title");
		form.append("cover", new File(["PNG"], "cover.png"));
		form.append("unexpected", new File(["x".repeat(500)], "x.bin"));
		form.append("attachments", new File(["1"], "one.txt"));
		form.append("attachments", new File(["2"], "two.txt"));
		form.append("after", "still read");
		return form;
	};

	const namesOf = (form: FormData) =>
		[...form].map(([name, value]) =>
			typeof value === "string" ? name : `${name}: ${value.name}`,
		);

	test("a file in another field is not in the form, and the fields are", async () => {
		const { form } = await collectFormData(await requestWith(sent()), {
			files: ["cover", "attachments"],
		});

		expect(namesOf(form)).toEqual([
			"title",
			"cover: cover.png",
			"attachments: one.txt",
			"attachments: two.txt",
			"after",
		]);
		expect(form.get("after")).toBe("still read");
	});

	test("it is not given to the storage", async () => {
		const storage = memoryStorage();
		const names: string[] = [];
		const watching: FileStorage = {
			...storage,
			store: (content, info) => {
				names.push(info.name);
				return storage.store(content, info);
			},
		};

		const { form, cleanup } = await collectFormData(await requestWith(sent()), {
			files: ["cover", "attachments"],
			storage: watching,
		});

		expect(names).toEqual(["cover.png", "one.txt", "two.txt"]);
		expect(form.getAll("attachments")).toHaveLength(2);
		expect(form.has("unexpected")).toBe(false);
		await cleanup();
		expect(storage.temporary.size).toBe(0);
	});

	test("nor to an upload handler", async () => {
		const names: string[] = [];

		await collectFormData(await requestWith(sent()), {
			files: ["cover"],
			upload: (file) => void names.push(file.name),
		});

		expect(names).toEqual(["cover"]);
	});

	test("it is not counted as a file, and is under no limit of a file", async () => {
		const options = { files: ["cover"], maxFiles: 1, maxFileSize: 10 };

		const { form } = await collectFormData(await requestWith(sent()), options);
		expect(namesOf(form)).toEqual(["title", "cover: cover.png", "after"]);

		// It is a part, and bytes of the body.
		expect(
			await limitOf(
				collectFormData(await requestWith(sent()), { ...options, maxParts: 3 }),
			),
		).toBe("maxParts 3");
		expect(
			await limitOf(
				collectFormData(await requestWith(sent()), {
					...options,
					maxSize: 600,
				}),
			),
		).toBe("maxSize 600");
	});

	test("with none, no field may have a file", async () => {
		const { form } = await collectFormData(await requestWith(sent()), {
			files: [],
		});

		expect(namesOf(form)).toEqual(["title", "after"]);
	});

	test("without it a file is taken in any field", async () => {
		const { form } = await collectFormData(await requestWith(sent()));

		expect(namesOf(form)).toHaveLength(6);
	});

	test("an empty file input in another field is not in the form either", async () => {
		expect([...(await collectFormData(emptyInput("cover"))).form]).toHaveLength(
			1,
		);
		expect([
			...(await collectFormData(emptyInput("cover"), { files: ["cover"] }))
				.form,
		]).toHaveLength(1);
		expect([
			...(await collectFormData(emptyInput("cover"), { files: ["other"] }))
				.form,
		]).toHaveLength(0);
	});

	test("a form that is not multipart is as it was", async () => {
		const { form } = await collectFormData(urlEncoded("cover=text&b=2"), {
			files: [],
		});

		expect([...form]).toEqual([
			["cover", "text"],
			["b", "2"],
		]);
	});
});
