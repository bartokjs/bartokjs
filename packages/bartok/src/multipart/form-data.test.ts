import { describe, expect, test } from "vitest";
import type { BartokRequest } from "../request.ts";
import { readFormData } from "./form-data.ts";
import { MultipartError } from "./multipart.ts";

const encoder = new TextEncoder();

// As much of a request as the reader looks at.
function requestOf(
	contentType: string | null,
	body: Uint8Array,
	chunkSize = 7,
): BartokRequest {
	const headers = new Headers();
	if (contentType !== null) headers.set("content-type", contentType);

	return {
		headers,
		stream: (async function* () {
			for (let i = 0; i < body.length; i += chunkSize) {
				yield body.subarray(i, i + chunkSize);
			}
		})(),
	} as unknown as BartokRequest;
}

// A request with a form as the platform itself writes one.
async function requestWith(form: FormData): Promise<BartokRequest> {
	const response = new Response(form);
	return requestOf(
		response.headers.get("content-type"),
		new Uint8Array(await response.arrayBuffer()),
	);
}

const textRequest = (text: string, contentType = FORM) =>
	requestOf(contentType, encoder.encode(text));

const FORM = "multipart/form-data; boundary=b";

interface Read {
	name: string;
	filename: string | undefined;
	contentType: string | undefined;
	body: string;
}

async function read(request: BartokRequest): Promise<Read[]> {
	const parts: Read[] = [];
	for await (const part of readFormData(request)) {
		parts.push({
			name: part.name,
			filename: part.filename,
			contentType: part.contentType,
			body: await part.text(0),
		});
	}
	return parts;
}

describe("readFormData", () => {
	test("reads a form that the platform wrote", async () => {
		const form = new FormData();
		form.append("title", "A title");
		form.append("empty", "");
		form.append("lines", "one\r\ntwo");
		form.append("tag", "first");
		form.append("tag", "second");
		form.append(
			"file",
			new File(["<p>Hello</p>"], "hello.html", { type: "text/html" }),
		);
		form.append("untyped", new File([new Uint8Array([0, 13, 10, 45])], "raw"));

		expect(await read(await requestWith(form))).toEqual([
			{
				name: "title",
				filename: undefined,
				contentType: undefined,
				body: "A title",
			},
			{ name: "empty", filename: undefined, contentType: undefined, body: "" },
			{
				name: "lines",
				filename: undefined,
				contentType: undefined,
				body: "one\r\ntwo",
			},
			{
				name: "tag",
				filename: undefined,
				contentType: undefined,
				body: "first",
			},
			{
				name: "tag",
				filename: undefined,
				contentType: undefined,
				body: "second",
			},
			{
				name: "file",
				filename: "hello.html",
				contentType: "text/html",
				body: "<p>Hello</p>",
			},
			{
				name: "untyped",
				filename: "raw",
				contentType: "application/octet-stream",
				body: "\0\r\n-",
			},
		]);
	});

	test("names and file names come back as they were given", async () => {
		const names = [
			"şöyle böyle",
			'with "quotes"',
			"with\r\nlines",
			"semi;colon=equals",
			"back\\slash",
			"日本語",
		];

		const form = new FormData();
		for (const name of names) {
			form.append(name, new File(["x"], name));
		}

		const parts = await read(await requestWith(form));
		expect(parts.map((part) => part.name)).toEqual(names);
		expect(parts.map((part) => part.filename)).toEqual(names);
	});

	test("a field is told from a file by its file name", async () => {
		const parts = await read(
			textRequest(
				[
					"--b\r\n",
					'Content-Disposition: form-data; name="field"\r\n',
					"Content-Type: text/plain; charset=utf-8\r\n",
					"\r\n",
					"value\r\n",
					"--b\r\n",
					'content-disposition: FORM-DATA; filename="C:\\Users\\ada\\notes.txt"; name="file"\r\n',
					"\r\n",
					"content\r\n",
					"--b--",
				].join(""),
			),
		);

		expect(parts).toEqual([
			{
				name: "field",
				filename: undefined,
				contentType: "text/plain; charset=utf-8",
				body: "value",
			},
			{
				name: "file",
				filename: "C:\\Users\\ada\\notes.txt",
				contentType: undefined,
				body: "content",
			},
		]);
	});

	test("a file input that was left empty is a file without a name or content", async () => {
		// As browsers send one. Node leaves the file name out of such a part.
		const parts = await read(
			textRequest(
				'--b\r\nContent-Disposition: form-data; name="upload"; filename=""\r\nContent-Type: application/octet-stream\r\n\r\n\r\n--b--',
			),
		);

		expect(parts).toEqual([
			{
				name: "upload",
				filename: "",
				contentType: "application/octet-stream",
				body: "",
			},
		]);
	});

	test("the raw headers of a part are there too", async () => {
		const request = textRequest(
			'--b\r\nContent-Disposition: form-data; name="a"\r\nX-Extra: 1\r\n\r\n\r\n--b--',
		);
		for await (const part of readFormData(request)) {
			expect(part.headers.get("x-extra")).toBe("1");
			expect(part.bodyUsed).toBe(false);
			expect(await part.bytes(0)).toEqual(new Uint8Array(0));
			expect(part.bodyUsed).toBe(true);
		}
	});

	test("an earlier field is at hand when a file comes", async () => {
		const form = new FormData();
		form.append("token", "secret");
		form.append("project", "42");
		form.append("file", new File(["one"], "one.txt"));
		form.append("file", new File(["two"], "two.txt"));

		const fields: Record<string, string> = {};
		const stored: string[] = [];

		for await (const part of readFormData(await requestWith(form))) {
			if (part.filename === undefined) {
				fields[part.name] = await part.text(100);
				continue;
			}

			expect(fields.token).toBe("secret");
			let content = "";
			for await (const chunk of part.stream) {
				content += new TextDecoder().decode(chunk);
			}
			stored.push(`${fields.project}/${part.filename}: ${content}`);
		}

		expect(stored).toEqual(["42/one.txt: one", "42/two.txt: two"]);
	});

	describe("refuses", () => {
		test.each([
			null,
			"application/x-www-form-urlencoded",
			"multipart/mixed; boundary=b",
			"multipart/form-data",
			"multipart/form-data; boundary=",
		])("the content type %j, before it reads", (contentType) => {
			let read = false;
			const request = {
				headers: new Headers(
					contentType ? { "content-type": contentType } : {},
				),
				get stream() {
					read = true;
					return [];
				},
			} as unknown as BartokRequest;

			let thrown: unknown;
			try {
				readFormData(request);
			} catch (error) {
				thrown = error;
			}

			expect(thrown).toBeInstanceOf(MultipartError);
			expect((thrown as MultipartError).code).toBe("contentType");
			expect(read).toBe(false);
		});

		test.each([
			["a part without Content-Disposition", "X-A: 1\r\n"],
			["a part without headers", ""],
			["another disposition", 'Content-Disposition: attachment; name="a"\r\n'],
			[
				"a part without a name",
				'Content-Disposition: form-data; filename="a"\r\n',
			],
			// What another reader of the same bytes reads in another way.
			[
				"a part with two names",
				'Content-Disposition: form-data; name="a"; name="b"\r\n',
			],
			[
				"a part with two file names",
				'Content-Disposition: form-data; name="a"; filename="a.txt"; filename="b.php"\r\n',
			],
			[
				"a part with two dispositions",
				'Content-Disposition: form-data; name="a"\r\nContent-Disposition: form-data; name="b"\r\n',
			],
			[
				"a name with text behind its closing quote",
				'Content-Disposition: form-data; name="a"junk; filename="b"\r\n',
			],
			[
				"a file name that a backslash before a quote would hide",
				'Content-Disposition: form-data; name="a\\"; filename=\\"b"\r\n',
			],
			[
				"a part with a filename* alone, which is a file to some",
				"Content-Disposition: form-data; name=\"f\"; filename*=UTF-8''%E2%82%AC.txt\r\n",
			],
			[
				"a part with a filename* that names another file",
				'Content-Disposition: form-data; name="f"; filename="a.txt"; FILENAME*=UTF-8\'\'b.php\r\n',
			],
			[
				"a file name with a quote that a backslash would keep",
				'Content-Disposition: form-data; name="f"; filename="a\\"b.txt"\r\n',
			],
		])("%s", async (_, headers) => {
			const reading = read(textRequest(`--b\r\n${headers}\r\nbody\r\n--b--`));
			await expect(reading).rejects.toMatchObject({ code: "malformed" });
		});

		test("a body that was cut off", async () => {
			const reading = read(
				textRequest(
					'--b\r\nContent-Disposition: form-data; name="a"\r\n\r\nbo',
				),
			);
			await expect(reading).rejects.toMatchObject({ code: "truncated" });
		});

		test("a body over maxSize", async () => {
			const request = textRequest(
				'--b\r\nContent-Disposition: form-data; name="a"\r\n\r\nbody\r\n--b--',
			);
			const reading = (async () => {
				for await (const part of readFormData(request, { maxSize: 20 })) {
					void part;
				}
			})();
			await expect(reading).rejects.toThrow(RangeError);
		});
	});

	test("a loop that is left early gives up the body", async () => {
		let returned = false;
		const body = encoder.encode(
			'--b\r\nContent-Disposition: form-data; name="a"\r\n\r\nbody\r\n--b--',
		);
		const request = {
			headers: new Headers({ "content-type": FORM }),
			stream: {
				[Symbol.asyncIterator]: () => {
					let sent = false;
					return {
						next: () => {
							const result = sent
								? { done: true as const, value: undefined }
								: { done: false as const, value: body };
							sent = true;
							return Promise.resolve(result);
						},
						return: () => {
							returned = true;
							return Promise.resolve({ done: true as const, value: undefined });
						},
					};
				},
			},
		} as unknown as BartokRequest;

		for await (const part of readFormData(request)) {
			void part;
			break;
		}

		expect(returned).toBe(true);
	});
});
