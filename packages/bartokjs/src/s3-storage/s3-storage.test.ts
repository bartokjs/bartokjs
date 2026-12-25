import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
} from "vitest";
import { collectFormData } from "../multipart/parse-form-data.ts";
import { storedFile } from "../multipart/stored-file-response.ts";
import { StoredFile } from "../multipart/stored-file.ts";
import type { BartokRequest } from "../request.ts";
import type { FakeS3 } from "./fake-s3.ts";
import {
	checksFor,
	fakeTarget,
	objectsUnder,
	REAL_TARGETS,
	s3UnderTest,
	theFake,
	uploadsUnder,
	type S3Target,
} from "./fixture-main.ts";
import { S3Error, s3Storage } from "./s3-storage.ts";
import {
	EMPTY_HASH,
	encodePath,
	encodeQuery,
	sha256Hex,
	sign,
} from "./sigv4.ts";

const MEBIBYTE = 1024 * 1024;
const PART = 5 * MEBIBYTE;

const encoder = new TextEncoder();

async function* textOf(text: string): AsyncGenerator<Uint8Array> {
	yield await Promise.resolve(encoder.encode(text));
}

async function* bytesOf(
	size: number,
	chunkSize = 64 * 1024,
): AsyncGenerator<Uint8Array> {
	for (let sent = 0; sent < size; sent += chunkSize) {
		yield await Promise.resolve(
			new Uint8Array(Math.min(chunkSize, size - sent)).fill(sent / chunkSize),
		);
	}
}

const sleep = (ms: number) =>
	new Promise<void>((resolve) => setTimeout(resolve, ms));

let fake: FakeS3;
let target: S3Target;

beforeAll(async () => {
	fake = await theFake();
	target = await fakeTarget();
});

afterAll(() => fake.close());

beforeEach(() => {
	fake.requests.length = 0;
	fake.seen.length = 0;
	fake.failing = [];
	fake.match = () => true;
	fake.pageSize = 1000;
});

// The requests without what differs from run to run.
const asked = () =>
	fake.requests.map((request) =>
		request
			.replace(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, "KEY")
			.replace(/test\/KEY\//, "")
			.replace(/upload-\d+/, "ID"),
	);

describe("the signature", () => {
	// The examples of the documentation of S3, "Signature Calculations for
	// the Authorization Header: Transferring Payload in a Single Chunk".
	const example = {
		host: "examplebucket.s3.amazonaws.com",
		credentials: {
			accessKeyId: "AKIAIOSFODNN7EXAMPLE",
			secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
		},
		region: "us-east-1",
		now: new Date("2013-05-24T00:00:00Z"),
	};
	const credential =
		"AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request";

	test("of a GET with a range is the one of the documentation", async () => {
		const headers = await sign({
			...example,
			method: "GET",
			path: encodePath("/test.txt"),
			query: "",
			headers: { range: "bytes=0-9" },
			payloadHash: EMPTY_HASH,
		});

		expect(headers.authorization).toBe(
			`${credential},SignedHeaders=host;range;x-amz-content-sha256;x-amz-date,Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41`,
		);
		expect(headers).toMatchObject({
			host: "examplebucket.s3.amazonaws.com",
			range: "bytes=0-9",
			"x-amz-date": "20130524T000000Z",
			"x-amz-content-sha256": EMPTY_HASH,
		});
	});

	test("of a PUT with a body and a key that is encoded", async () => {
		const payloadHash = await sha256Hex("Welcome to Amazon S3.");
		expect(payloadHash).toBe(
			"44ce7dd67c959e0d3524ffac1771dfbba87d2b6b4b4e99e42034a8b803f8b072",
		);
		expect(encodePath("/test$file.text")).toBe("/test%24file.text");

		const headers = await sign({
			...example,
			method: "PUT",
			path: encodePath("/test$file.text"),
			query: "",
			headers: {
				date: "Fri, 24 May 2013 00:00:00 GMT",
				"x-amz-storage-class": "REDUCED_REDUNDANCY",
			},
			payloadHash,
		});

		expect(headers.authorization).toBe(
			`${credential},SignedHeaders=date;host;x-amz-content-sha256;x-amz-date;x-amz-storage-class,Signature=98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd`,
		);
	});

	test("of a query without a value, and of one with two pairs", async () => {
		expect(encodeQuery([["lifecycle", ""]])).toBe("lifecycle=");
		const lifecycle = await sign({
			...example,
			method: "GET",
			path: "/",
			query: encodeQuery([["lifecycle", ""]]),
			headers: {},
			payloadHash: EMPTY_HASH,
		});
		expect(lifecycle.authorization).toBe(
			`${credential},SignedHeaders=host;x-amz-content-sha256;x-amz-date,Signature=fea454ca298b7da1c68078a5d1bdbfbbe0d65c699e0f91ac7a200a0136783543`,
		);

		// Given in the other order: the signature takes them sorted.
		const query = encodeQuery([
			["prefix", "J"],
			["max-keys", "2"],
		]);
		expect(query).toBe("max-keys=2&prefix=J");
		const list = await sign({
			...example,
			method: "GET",
			path: "/",
			query,
			headers: {},
			payloadHash: EMPTY_HASH,
		});
		expect(list.authorization).toBe(
			`${credential},SignedHeaders=host;x-amz-content-sha256;x-amz-date,Signature=34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7`,
		);
	});

	test("what is encoded is everything but letters, digits and four marks", () => {
		expect(encodePath("/a b/ü/!'()*~-._/%41+&=?#")).toBe(
			"/a%20b/%C3%BC/%21%27%28%29%2A~-._/%2541%2B%26%3D%3F%23",
		);
		expect(
			encodeQuery([
				["b", "2"],
				["a", "x y/z"],
				["a", "!"],
				["A", "ü"],
			]),
		).toBe("A=%C3%BC&a=%21&a=x%20y%2Fz&b=2");
		expect(encodeQuery([])).toBe("");
	});

	test("has the session token when the credentials have one", async () => {
		const headers = await sign({
			...example,
			credentials: { ...example.credentials, sessionToken: "the-token" },
			method: "GET",
			path: "/",
			query: "",
			headers: {},
			payloadHash: EMPTY_HASH,
		});

		expect(headers["x-amz-security-token"]).toBe("the-token");
		expect(headers.authorization).toContain(
			"SignedHeaders=host;x-amz-content-sha256;x-amz-date;x-amz-security-token,",
		);
	});
});

describe("the S3 storage against the S3 in memory", () => {
	test.each(Object.entries(checksFor("fake", fakeTarget, false)))(
		"%s",
		(_, check) => check(),
		30_000,
	);
});

describe.each(REAL_TARGETS)("the S3 storage against $name", (real) => {
	test.each(
		Object.entries(checksFor(real.name, () => Promise.resolve(real), true)),
	)("%s", (_, check) => check(), 60_000);

	test("sweep() takes an upload that was begun and left, where the service lists them", async () => {
		const under = s3UnderTest(real);
		// A file whose first part is sent, and whose rest never comes.
		const never = async function* () {
			yield new Uint8Array(PART);
			await new Promise(() => {});
		};
		void under.storage.store(never(), { name: "left" });
		for (let i = 0; i < 100; i++) {
			if ((await uploadsUnder(real, under.temporaryPrefix)).length > 0) break;
			await sleep(50);
		}
		await sleep(1100);

		const swept = await under.storage.sweep(0);

		if (real.uploadsByPrefix === false) {
			// MinIO: the service takes them away itself, after a day.
			expect(swept).toBe(0);
		} else {
			expect(swept).toBe(1);
			expect(await under.temporary()).toBe(0);
		}
	}, 60_000);
});

describe("the requests that it makes", () => {
	test("a small file is one request, and so are keeping, finding and removing it", async () => {
		const { storage } = s3UnderTest(target);

		const file = await storage.store(textOf("small"), { name: "small.txt" });
		expect(asked()).toEqual(["PUT /fake-bucket/tmp/KEY"]);

		fake.requests.length = 0;
		await file.keep();
		expect(asked()).toEqual([
			"PUT /fake-bucket/KEY",
			"DELETE /fake-bucket/tmp/KEY",
		]);
		expect(fake.seen.at(-2)!["x-amz-copy-source"]).toBe(
			`/fake-bucket/${fake.requests[1]!.split("/fake-bucket/")[1]}`,
		);

		fake.requests.length = 0;
		const again = (await storage.get(file.key))!;
		expect(asked()).toEqual(["HEAD /fake-bucket/KEY"]);

		fake.requests.length = 0;
		expect(await again.slice(1, 4).text()).toBe("mal");
		expect(asked()).toEqual(["GET /fake-bucket/KEY"]);
		expect(fake.seen.at(-1)!.range).toBe("bytes=1-3");

		fake.requests.length = 0;
		await storage.remove(file.key);
		expect(asked()).toEqual(["DELETE /fake-bucket/KEY"]);
	});

	test("an empty range and a key that is none ask nothing", async () => {
		const { storage } = s3UnderTest(target);
		const file = await storage.store(textOf("x"), { name: "x" });
		fake.requests.length = 0;

		expect(await file.slice(1).text()).toBe("");
		expect(await storage.get("../etc/passwd")).toBeUndefined();
		await storage.remove("not-a-key");

		expect(fake.requests).toEqual([]);
	});

	test("a file over the part size goes in parts of that size, to the byte", async () => {
		const under = s3UnderTest(target);
		let sizes: number[] = [];
		fake.match = (request) => {
			// Looked at when the upload is completed, before it is gone.
			if (request.startsWith("POST") && request.includes("uploadId=")) {
				sizes = [...fake.uploads.values()].flatMap((upload) =>
					upload.key.startsWith(under.temporaryPrefix)
						? [...upload.parts.values()].map((part) => part.bytes.length)
						: [],
				);
			}
			return false;
		};
		fake.failing = [500];

		// In chunks that do not divide a part.
		const file = await under.storage.store(bytesOf(2 * PART + 1, 99_991), {
			name: "parts.bin",
			type: "application/x-parts",
		});

		expect(asked()).toEqual([
			"POST /fake-bucket/tmp/KEY?uploads=",
			"PUT /fake-bucket/tmp/KEY?partNumber=1&uploadId=ID",
			"PUT /fake-bucket/tmp/KEY?partNumber=2&uploadId=ID",
			"PUT /fake-bucket/tmp/KEY?partNumber=3&uploadId=ID",
			"POST /fake-bucket/tmp/KEY?uploadId=ID",
		]);
		expect(sizes).toEqual([PART, PART, 1]);
		expect(file.size).toBe(2 * PART + 1);
		// What says the name and the type goes with the first request.
		expect(fake.seen[0]).toMatchObject({
			"x-amz-meta-name": "parts.bin",
			"x-amz-meta-type": "application%2Fx-parts",
			"content-type": "application/x-parts",
		});
		expect(await file.slice(PART - 1, PART + 1).bytes()).toEqual(
			new Uint8Array([
				Math.floor((PART - 1) / 99_991),
				Math.floor(PART / 99_991),
			]),
		);
	});

	test("a file of the part size to the byte is an upload of one part, and one chunk of many parts is cut", async () => {
		const { storage } = s3UnderTest(target);

		await storage.store(bytesOf(PART, PART), { name: "one" });
		expect(asked()).toEqual([
			"POST /fake-bucket/tmp/KEY?uploads=",
			"PUT /fake-bucket/tmp/KEY?partNumber=1&uploadId=ID",
			"POST /fake-bucket/tmp/KEY?uploadId=ID",
		]);

		fake.requests.length = 0;
		const whole = await storage.store(bytesOf(2 * PART + 5, 3 * PART), {
			name: "chunk",
		});
		expect(asked()).toHaveLength(5);
		expect(whole.size).toBe(2 * PART + 5);

		fake.requests.length = 0;
		await storage.store(bytesOf(PART - 1, PART), { name: "under" });
		expect(asked()).toEqual(["PUT /fake-bucket/tmp/KEY"]);
	});

	test("a prefix with anything in it is sent as it is signed", async () => {
		const prefix = `test/${crypto.randomUUID()}/up loads/ü+&=!'()*~$@,;:/`;
		const under = s3UnderTest(target, { prefix });

		const file = await under.storage.store(textOf("x"), { name: "x" });
		await file.keep();
		const left = await under.storage.store(textOf("y"), { name: "y" });

		expect(await (await under.storage.get(file.key))!.text()).toBe("x");
		expect([...fake.objects.keys()]).toContain(prefix + file.key);
		expect([...fake.objects.keys()]).toContain(`${prefix}tmp/${left.key}`);
		expect(await under.storage.sweep(-1000)).toBe(1);
		await under.storage.remove(file.key);
		expect(await objectsUnder(target, prefix)).toEqual([]);
	});

	test("the endpoint may end in a slash, and the prefixes are what they are told", async () => {
		const prefix = `test/${crypto.randomUUID()}/kept/`;
		const temporaryPrefix = `test/${crypto.randomUUID()}/incoming/`;
		const storage = s3Storage({
			endpoint: target.endpoint + "/",
			region: target.region,
			bucket: target.bucket,
			credentials: target,
			prefix,
			temporaryPrefix,
		});

		const file = await storage.store(textOf("x"), { name: "x" });
		expect([...fake.objects.keys()]).toContain(temporaryPrefix + file.key);
		await file.keep();
		expect([...fake.objects.keys()]).toContain(prefix + file.key);
		expect([...fake.objects.keys()]).not.toContain(temporaryPrefix + file.key);
	});
});

describe("a file as a response", () => {
	const request = (headers: Record<string, string> = {}, method = "GET") => ({
		method,
		headers: new Headers(headers),
	});

	async function textOfBody(body: unknown): Promise<string> {
		let text = "";
		for await (const chunk of body as AsyncIterable<Uint8Array>) {
			text += new TextDecoder().decode(chunk);
		}
		return text;
	}

	test("has the entity tag that the service says, and the storage is asked for no more than is sent", async () => {
		const { storage } = s3UnderTest(target);
		const stored = await storage.store(textOf("the content"), {
			name: "content.txt",
			type: "text/plain",
		});
		// What the service has not said yet.
		expect(stored.etag).toBeUndefined();
		await stored.keep();

		const file = (await storage.get(stored.key))!;
		expect(file.etag).toMatch(/^"[0-9a-f]{32}"$/);
		fake.requests.length = 0;

		const whole = storedFile(request(), file);
		expect(whole.status).toBe(200);
		expect(whole.headers.get("etag")).toBe(file.etag);
		expect(whole.headers.get("content-type")).toBe("text/plain");
		expect(whole.headers.get("content-length")).toBe("11");
		// Nothing is asked for a response that is not read.
		expect(asked()).toEqual([]);
		expect(await textOfBody(whole.body)).toBe("the content");
		expect(asked()).toEqual(["GET /fake-bucket/KEY"]);
		expect(fake.seen.at(-1)!.range).toBe("bytes=0-10");

		// A download that goes on, by the tag, which is not a weak one.
		fake.requests.length = 0;
		const part = storedFile(
			request({ range: "bytes=4-", "if-range": file.etag! }),
			file,
		);
		expect(part.status).toBe(206);
		expect(part.headers.get("content-range")).toBe("bytes 4-10/11");
		expect(await textOfBody(part.body)).toBe("content");
		expect(asked()).toEqual(["GET /fake-bucket/KEY"]);
		expect(fake.seen.at(-1)!.range).toBe("bytes=4-10");

		fake.requests.length = 0;
		const same = storedFile(request({ "if-none-match": file.etag! }), file);
		expect(same.status).toBe(304);
		expect(storedFile(request({}, "HEAD"), file).body).toBeNull();
		expect(asked()).toEqual([]);
	});

	test("what a service says that is no entity tag is not the file's", async () => {
		const under = s3UnderTest(target);
		const stored = await under.storage.store(textOf("x"), { name: "x" });
		await stored.keep();

		// The same bucket behind a service that says another tag, or none.
		const saying = (etag: string | null) =>
			s3UnderTest(target, {
				prefix: under.prefix,
				fetch: async (url, init) => {
					const response = await fetch(url, init);
					const headers = new Headers(response.headers);
					if (etag === null) headers.delete("etag");
					else headers.set("etag", etag);
					return new Response(response.body, {
						status: response.status,
						headers,
					});
				},
			}).storage;

		expect((await saying('W/"weak"').get(stored.key))!.etag).toBe('W/"weak"');
		expect((await saying("no-quotes").get(stored.key))!.etag).toBeUndefined();

		const untagged = (await saying(null).get(stored.key))!;
		expect(untagged.etag).toBeUndefined();
		// The response has a tag of the file's size and time then.
		expect(storedFile(request(), untagged).headers.get("etag")).toMatch(
			/^W\/"1-[0-9a-f]+"$/,
		);
	});
});

describe("the name and the type of a file", () => {
	test("are in the metadata of the object, encoded as a part of a URL is", async () => {
		const under = s3UnderTest(target);

		const file = await under.storage.store(textOf("x"), {
			name: "Ünï cödé 名前.txt",
			type: "text/plain; charset=utf-8",
		});

		expect(fake.objects.get(under.temporaryPrefix + file.key)!.headers).toEqual(
			{
				"x-amz-meta-name": encodeURIComponent("Ünï cödé 名前.txt"),
				"x-amz-meta-type": "text%2Fplain%3B%20charset%3Dutf-8",
				"content-type": "text/plain; charset=utf-8",
			},
		);
	});

	test("a file without a type or a name has none in the metadata", async () => {
		const under = s3UnderTest(target);

		const file = await under.storage.store(textOf("x"), { name: "" });

		expect(fake.objects.get(under.temporaryPrefix + file.key)!.headers).toEqual(
			{},
		);
	});

	test("a type that a header does not take is in the metadata alone", async () => {
		const under = s3UnderTest(target);

		const file = await under.storage.store(textOf("x"), {
			name: "x",
			type: "téxt/pläin\r\nx: y",
		});

		expect(fake.objects.get(under.temporaryPrefix + file.key)!.headers).toEqual(
			{
				"x-amz-meta-name": "x",
				"x-amz-meta-type": encodeURIComponent("téxt/pläin\r\nx: y"),
			},
		);
	});

	test("a name is cut to what the metadata has room for, and the file has the name that was stored", async () => {
		const { storage } = s3UnderTest(target);

		const file = await storage.store(textOf("x"), {
			name: "名".repeat(2000) + ".txt",
			type: "x/" + "y".repeat(300),
		});

		// Nine bytes each, encoded, in 1024.
		expect(file.name).toBe("名".repeat(113));
		await file.keep();
		const again = (await storage.get(file.key))!;
		expect(again.name).toBe("名".repeat(113));
		// A type that long is none.
		expect(again.type).toBe("");
	});

	test("an object that something else put there has neither", async () => {
		const under = s3UnderTest(target);
		const key = crypto.randomUUID();
		fake.objects.set(under.prefix + key, {
			bytes: encoder.encode("by hand"),
			headers: { "content-type": "text/plain", "x-amz-meta-name": "%zz" },
			modified: new Date("2020-02-02T02:02:02Z"),
		});

		const file = (await under.storage.get(key))!;

		expect([file.name, file.type, file.size, file.lastModified]).toEqual([
			"%zz",
			"",
			7,
			Date.parse("2020-02-02T02:02:02Z"),
		]);
		expect(await file.text()).toBe("by hand");
	});
});

describe("when the service fails", () => {
	test("a request that is answered with a 503 is made again", async () => {
		const { storage } = s3UnderTest(target);
		fake.failing = [503];

		const file = await storage.store(textOf("x"), { name: "x" });

		expect(asked()).toEqual([
			"PUT /fake-bucket/tmp/KEY",
			"PUT /fake-bucket/tmp/KEY",
		]);
		expect(await file.text()).toBe("x");
	});

	test("and no more often than it is told, after which the answer is thrown", async () => {
		const { storage } = s3UnderTest(target, { retries: 1 });
		fake.failing = [500, 503, 500];

		const failure = await storage
			.store(textOf("x"), { name: "x" })
			.catch((error: unknown) => error);

		expect(failure).toBeInstanceOf(S3Error);
		expect(failure).toMatchObject({
			name: "S3Error",
			status: 503,
			code: "SlowDown",
			message:
				"S3 answered 503 SlowDown when asked to store a file: Told to fail",
		});
		expect(fake.requests).toHaveLength(2);
		fake.failing = [];

		const never = s3UnderTest(target, { retries: 0 }).storage;
		fake.failing = [500];
		await expect(never.store(textOf("x"), { name: "x" })).rejects.toThrow(
			S3Error,
		);
	});

	test("a request that is refused is not made again", async () => {
		const { storage } = s3UnderTest(target);
		fake.failing = [403];

		await expect(
			storage.store(textOf("x"), { name: "x" }),
		).rejects.toMatchObject({ status: 403, code: "InternalError" });
		expect(fake.requests).toHaveLength(1);
	});

	test("a service that cannot be reached is tried again, and then its error is thrown", async () => {
		let calls = 0;
		const unreachable = new TypeError("fetch failed");
		const flaky = s3UnderTest(target, {
			fetch: (url, init) =>
				++calls <= 2 ? Promise.reject(unreachable) : fetch(url, init),
		}).storage;

		expect(await (await flaky.store(textOf("x"), { name: "x" })).text()).toBe(
			"x",
		);
		expect(calls).toBe(4);

		const down = s3UnderTest(target, {
			fetch: () => Promise.reject(unreachable),
			retries: 1,
		}).storage;
		await expect(down.store(textOf("x"), { name: "x" })).rejects.toBe(
			unreachable,
		);
	});

	test("an upload whose part is refused is aborted", async () => {
		const under = s3UnderTest(target);
		fake.match = (request) => request.includes("partNumber=2");
		fake.failing = [403];

		await expect(
			under.storage.store(bytesOf(2 * PART + 1), { name: "x" }),
		).rejects.toMatchObject({
			status: 403,
			message: expect.stringContaining("store a part of a file") as string,
		});

		expect(asked().at(-1)).toBe("DELETE /fake-bucket/tmp/KEY?uploadId=ID");
		expect(await under.temporary()).toBe(0);
	});

	test("an upload that cannot be aborted is reported, and what failed first is thrown", async () => {
		const reported: unknown[] = [];
		const under = s3UnderTest(target, {
			onUnhandledError: (error) => reported.push(error),
		});
		fake.match = (request) =>
			request.includes("partNumber=2") || request.startsWith("DELETE");
		fake.failing = [403, 403];

		await expect(
			under.storage.store(bytesOf(2 * PART + 1), { name: "x" }),
		).rejects.toMatchObject({
			message: expect.stringContaining("store a part of a file") as string,
		});

		expect(reported).toHaveLength(1);
		expect(reported[0]).toMatchObject({
			status: 403,
			message: expect.stringContaining("abort an upload") as string,
		});
		// It is left for the sweep.
		expect(await under.temporary()).toBe(1);
		expect(await under.storage.sweep(-1000)).toBe(1);
		expect(await under.temporary()).toBe(0);
	});

	test("an upload whose stream fails is aborted", async () => {
		const under = s3UnderTest(target);
		const failure = new Error("The stream failed");
		const failing = async function* () {
			yield* bytesOf(PART + 1);
			throw failure;
		};

		await expect(under.storage.store(failing(), { name: "x" })).rejects.toBe(
			failure,
		);

		expect(asked()).toEqual([
			"POST /fake-bucket/tmp/KEY?uploads=",
			"PUT /fake-bucket/tmp/KEY?partNumber=1&uploadId=ID",
			"DELETE /fake-bucket/tmp/KEY?uploadId=ID",
		]);
	});

	test("a copy that says 200 and then that it failed leaves the file temporary", async () => {
		const under = s3UnderTest(target);
		const file = await under.storage.store(textOf("x"), { name: "x" });
		fake.failing = ["copy"];

		await expect(file.keep()).rejects.toMatchObject({
			name: "S3Error",
			status: 200,
			code: "InternalError",
		});

		expect(file.kept).toBe(false);
		expect([await under.temporary(), await under.kept()]).toEqual([1, 0]);
		expect(await file.text()).toBe("x");

		await file.keep();
		expect([await under.temporary(), await under.kept()]).toEqual([0, 1]);
	});

	test("a file is kept when its copy was made, though the temporary one could not be removed", async () => {
		const reported: unknown[] = [];
		const under = s3UnderTest(target, {
			onUnhandledError: (error) => reported.push(error),
		});
		const file = await under.storage.store(textOf("x"), { name: "x" });
		fake.match = (request) => request.startsWith("DELETE");
		fake.failing = [403];

		await file.keep();

		expect(file.kept).toBe(true);
		expect(reported).toHaveLength(1);
		expect([await under.temporary(), await under.kept()]).toEqual([1, 1]);
		expect(await file.text()).toBe("x");
		// The sweep takes what is left.
		expect(await under.storage.sweep(-1000)).toBe(1);
		expect(await (await under.storage.get(file.key))!.text()).toBe("x");
	});

	test("looking for a file, and reading one, throw what the service answered", async () => {
		const { storage } = s3UnderTest(target);
		const file = await storage.store(textOf("x"), { name: "x" });
		await file.keep();

		fake.failing = [403];
		await expect(storage.get(file.key)).rejects.toMatchObject({
			status: 403,
			code: undefined,
		});

		await storage.remove(file.key);
		await expect(file.text()).rejects.toMatchObject({
			status: 404,
			code: "NoSuchKey",
		});
	});
});

describe("sweep()", () => {
	const old = () => new Date(Date.now() - 2 * 60 * 60 * 1000);

	test("follows a list that comes in pages", async () => {
		const under = s3UnderTest(target);
		for (let i = 0; i < 12; i++) {
			await under.storage.store(textOf("x"), { name: "x" });
		}
		fake.pageSize = 5;
		fake.requests.length = 0;

		expect(await under.storage.sweep(-1000)).toBe(12);

		expect(
			fake.requests.filter((request) => request.includes("list-type=2")),
		).toHaveLength(3);
		expect(await under.temporary()).toBe(0);
	});

	test("leaves what is under the temporary prefix and is not its own, and what is young", async () => {
		const under = s3UnderTest(target);
		const young = await under.storage.store(textOf("x"), { name: "x" });
		const aged = await under.storage.store(textOf("y"), { name: "y" });
		fake.objects.get(under.temporaryPrefix + aged.key)!.modified = old();
		fake.objects.set(under.temporaryPrefix + "notes.txt", {
			bytes: new Uint8Array(0),
			headers: {},
			modified: old(),
		});
		const deeper = `${under.temporaryPrefix}deeper/${crypto.randomUUID()}`;
		fake.objects.set(deeper, {
			bytes: new Uint8Array(0),
			headers: {},
			modified: old(),
		});

		expect(await under.storage.sweep()).toBe(1);

		expect((await objectsUnder(target, under.temporaryPrefix)).sort()).toEqual(
			[
				under.temporaryPrefix + young.key,
				under.temporaryPrefix + "notes.txt",
				deeper,
			].sort(),
		);
	});

	test("aborts the uploads that were begun and left, and not one whose last part is young", async () => {
		const under = s3UnderTest(target);
		const part = () => ({
			bytes: new Uint8Array(1),
			etag: '"x"',
			modified: old(),
		});
		const upload = (parts: [number, ReturnType<typeof part>][]) => ({
			key: under.temporaryPrefix + crypto.randomUUID(),
			headers: {},
			initiated: old(),
			parts: new Map(parts),
		});
		const going = upload([
			[1, part()],
			[2, part()],
			[3, { ...part(), modified: new Date() }],
		]);
		fake.uploads.set("left-without-parts", upload([]));
		fake.uploads.set(
			"left-with-parts",
			upload([
				[1, part()],
				[2, part()],
			]),
		);
		fake.uploads.set("still-going", going);
		fake.uploads.set("young", { ...upload([]), initiated: new Date() });
		fake.uploads.set("not-its-own", {
			...upload([]),
			key: under.temporaryPrefix + "by-hand",
		});
		// A page of one, for the uploads and for their parts.
		fake.pageSize = 1;

		expect(await under.storage.sweep()).toBe(2);
		expect([...fake.uploads.keys()].sort()).toEqual([
			"not-its-own",
			"still-going",
			"young",
		]);

		// Its last part is old now.
		going.parts.get(3)!.modified = old();
		expect(await under.storage.sweep()).toBe(1);
		expect([...fake.uploads.keys()].sort()).toEqual(["not-its-own", "young"]);

		fake.uploads.clear();
	});
});

describe("the options", () => {
	test("a part size under what S3 takes is refused when the storage is made", () => {
		expect(() => s3UnderTest(target, { partSize: PART - 1 })).toThrow(
			RangeError,
		);
	});

	test("credentials that are a function are asked for each request, and a session token is sent", async () => {
		let asks = 0;
		const { storage } = s3UnderTest(target, {
			credentials: async () => {
				asks++;
				await Promise.resolve();
				// The S3 in memory does not know the token, and takes it as S3
				// takes one: it has to be signed.
				return { ...target, sessionToken: `token-${asks}` };
			},
		});

		const file = await storage.store(textOf("x"), { name: "x" });
		await file.keep();

		expect(asks).toBe(3);
		expect(fake.seen.map((headers) => headers["x-amz-security-token"])).toEqual(
			["token-1", "token-2", "token-3"],
		);
	});

	test("credentials that are wrong are refused by the service", async () => {
		const { storage } = s3UnderTest(target, {
			credentials: { ...target, secretAccessKey: "wrong" },
		});

		await expect(
			storage.store(textOf("x"), { name: "x" }),
		).rejects.toMatchObject({ status: 403, code: "SignatureDoesNotMatch" });
	});

	test("without an endpoint it is that of AWS for the region, with the bucket in the path", async () => {
		const urls: string[] = [];
		const storage = s3Storage({
			bucket: "my-bucket",
			region: "eu-central-1",
			credentials: target,
			prefix: "uploads/",
			retries: 0,
			fetch: (url, init) => {
				urls.push(`${init.method} ${url}`);
				expect(new Headers(init.headers).get("authorization")).toContain(
					"/eu-central-1/s3/aws4_request",
				);
				return Promise.resolve(new Response(null, { status: 404 }));
			},
		});

		expect(
			await storage.get("11111111-1111-4111-8111-111111111111"),
		).toBeUndefined();
		expect(urls).toEqual([
			"HEAD https://s3.eu-central-1.amazonaws.com/my-bucket/uploads/11111111-1111-4111-8111-111111111111",
		]);
	});
});

describe("with a form", () => {
	test("the files of a form go to the bucket, and what is not kept is removed", async () => {
		const under = s3UnderTest(target);
		const sent = new FormData();
		sent.append("title", "A title");
		sent.append("cover", new File(["PNG"], "cover.png", { type: "image/png" }));
		sent.append("draft", new File(["draft"], "draft.txt"));
		sent.append("unexpected", new File(["x"], "x.bin"));
		const body = new Response(sent);

		const { form, cleanup } = await collectFormData(
			{
				method: "POST",
				path: "/",
				headers: body.headers,
				stream: body.body,
				waitUntil() {},
			} as unknown as BartokRequest,
			{ files: ["cover", "draft"], storage: under.storage },
		);

		expect(await under.temporary()).toBe(2);
		const cover = StoredFile.from(form.get("cover"));
		expect([cover.name, cover.type, cover.size]).toEqual([
			"cover.png",
			"image/png",
			3,
		]);
		await cover.keep();
		await cleanup();

		expect([await under.temporary(), await under.kept()]).toEqual([0, 1]);
		expect(await (await under.storage.get(cover.key))!.text()).toBe("PNG");
	});
});
