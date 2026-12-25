// As much of S3 as the storage uses, in memory, for the tests: a server
// that checks the signature of every request against what came on the wire,
// with a signer of its own (on `node:crypto`, where the storage's is on Web
// Crypto), and that can be told to fail.
import { createHash, createHmac } from "node:crypto";
import {
	createServer,
	type IncomingHttpHeaders,
	type IncomingMessage,
	type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";

interface FakeObject {
	bytes: Uint8Array;
	headers: Record<string, string>;
	modified: Date;
}

interface FakeUpload {
	key: string;
	headers: Record<string, string>;
	initiated: Date;
	parts: Map<number, { bytes: Uint8Array; etag: string; modified: Date }>;
}

export interface FakeS3 {
	endpoint: string;
	region: string;
	bucket: string;
	credentials: { accessKeyId: string; secretAccessKey: string };
	objects: Map<string, FakeObject>;
	uploads: Map<string, FakeUpload>;
	/** Every request that the fake received, as `PUT /bucket/key?query`. */
	requests: string[];
	/** The headers of each request. */
	seen: IncomingHttpHeaders[];
	/**
	 * Failures that the next requests get instead of their responses, one
	 * for each request: a status code, or `copy` for a copy that responds
	 * with 200 and then reports that it failed. `match` selects the requests
	 * that they apply to.
	 */
	failing: (number | "copy")[];
	match: (request: string) => boolean;
	/** Maximum number of keys or uploads in a page of a list. */
	pageSize: number;
	close(): Promise<void>;
}

const sha256 = (data: Uint8Array | string) =>
	createHash("sha256").update(data).digest("hex");

const hmac = (key: Uint8Array | string, data: string) =>
	createHmac("sha256", key).update(data).digest();

const xml = (text: string) => `<?xml version="1.0" encoding="UTF-8"?>\n${text}`;

const escaped = (text: string) =>
	text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");

export async function fakeS3(): Promise<FakeS3> {
	const credentials = {
		accessKeyId: "AKIAFAKEFAKEFAKEFAKE",
		secretAccessKey: "fake/secret+key/for/the/tests/only/000000",
	};
	const region = "eu-fake-1";
	const bucket = "fake-bucket";
	const objects = new Map<string, FakeObject>();
	const uploads = new Map<string, FakeUpload>();
	let nextUpload = 1;

	// The signature of the request as it came: of its target and its headers
	// as they are on the wire, not as the storage believes it sent them.
	function signatureProblem(
		request: IncomingMessage,
		body: Uint8Array,
	): string | undefined {
		const authorization = request.headers.authorization ?? "";
		const match =
			/^AWS4-HMAC-SHA256 Credential=([^/]+)\/(\d{8})\/([^/]+)\/s3\/aws4_request, ?SignedHeaders=([a-z0-9;-]+), ?Signature=([0-9a-f]{64})$/.exec(
				authorization,
			);
		if (!match) return "The Authorization header is not one of SigV4";
		const [, accessKey, date, signedRegion, signedHeaders, signature] = match;
		if (accessKey !== credentials.accessKeyId) return "Another access key";
		if (signedRegion !== region) return "Another region";

		const amzDate = request.headers["x-amz-date"];
		if (typeof amzDate !== "string" || !amzDate.startsWith(date!)) {
			return "The date of the request is not that of its signature";
		}
		const at = Date.parse(
			amzDate.replace(
				/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/,
				"$1-$2-$3T$4:$5:$6Z",
			),
		);
		if (!(Math.abs(Date.now() - at) < 15 * 60 * 1000)) {
			return "The request is not of now";
		}

		const payloadHash = request.headers["x-amz-content-sha256"];
		if (payloadHash !== sha256(body)) {
			return "The hash of the payload is not that of the body";
		}

		const names = signedHeaders!.split(";");
		for (const needed of ["host", "x-amz-content-sha256", "x-amz-date"]) {
			if (!names.includes(needed)) return `${needed} is not signed`;
		}
		for (const name of Object.keys(request.headers)) {
			if (name.startsWith("x-amz-") && !names.includes(name)) {
				return `${name} is not signed`;
			}
		}

		const [path, query = ""] = request.url!.split("?");
		// Only what a canonical request may have, so that what was sent is
		// what was signed, byte for byte.
		if (/[^A-Za-z0-9\-._~%/]/.test(path!)) return "The path is not encoded";
		if (/[^A-Za-z0-9\-._~%=&]/.test(query)) return "The query is not encoded";
		const pairs = query === "" ? [] : query.split("&");
		if (pairs.join("&") !== [...pairs].sort().join("&")) {
			return "The query is not sorted";
		}

		const canonical = [
			request.method,
			path,
			pairs.map((pair) => (pair.includes("=") ? pair : pair + "=")).join("&"),
			...names.map((name) => {
				const value = request.headers[name];
				return `${name}:${String(value).trim().replace(/ +/g, " ")}`;
			}),
			"",
			signedHeaders,
			payloadHash,
		].join("\n");
		const scope = `${date}/${region}/s3/aws4_request`;
		const stringToSign = [
			"AWS4-HMAC-SHA256",
			amzDate,
			scope,
			sha256(canonical),
		].join("\n");
		const key = hmac(
			hmac(
				hmac(hmac("AWS4" + credentials.secretAccessKey, date!), region),
				"s3",
			),
			"aws4_request",
		);
		if (hmac(key, stringToSign).toString("hex") !== signature) {
			return "The signature does not match";
		}

		return undefined;
	}

	function metadataOf(request: IncomingMessage): Record<string, string> {
		const headers: Record<string, string> = {};
		for (const [name, value] of Object.entries(request.headers)) {
			if (name === "content-type" || name.startsWith("x-amz-meta-")) {
				headers[name] = String(value);
			}
		}
		return headers;
	}

	const fake: FakeS3 = {
		endpoint: "",
		region,
		bucket,
		credentials,
		objects,
		uploads,
		requests: [],
		seen: [],
		failing: [],
		match: () => true,
		pageSize: 1000,
		close: () =>
			new Promise((resolve) => {
				server.closeAllConnections();
				server.close(() => resolve());
			}),
	};

	async function handle(request: IncomingMessage, response: ServerResponse) {
		const chunks: Uint8Array[] = [];
		for await (const chunk of request) chunks.push(chunk as Uint8Array);
		const body = new Uint8Array(Buffer.concat(chunks));

		const said = `${request.method} ${request.url}`;
		fake.requests.push(said);
		fake.seen.push(request.headers);

		const error = (status: number, code: string, message = code) => {
			response.writeHead(status, { "content-type": "application/xml" });
			response.end(
				request.method === "HEAD"
					? undefined
					: xml(
							`<Error><Code>${code}</Code><Message>${escaped(message)}</Message></Error>`,
						),
			);
		};

		const problem = signatureProblem(request, body);
		if (problem) return error(403, "SignatureDoesNotMatch", problem);

		const url = new URL(request.url!, "http://fake");
		const query = url.searchParams;
		if (!url.pathname.startsWith(`/${bucket}`)) {
			return error(404, "NoSuchBucket");
		}
		const key = decodeURIComponent(url.pathname.slice(bucket.length + 2));

		let failure: number | "copy" | undefined;
		if (fake.failing.length > 0 && fake.match(said)) {
			failure = fake.failing.shift();
			if (typeof failure === "number") {
				return error(
					failure,
					failure === 503 ? "SlowDown" : "InternalError",
					"Told to fail",
				);
			}
		}

		const method = request.method!;

		// The bucket: its lists.
		if (key === "") {
			if (method !== "GET") return error(405, "MethodNotAllowed");
			const prefix = query.get("prefix") ?? "";

			if (query.has("uploads")) {
				const all = [...uploads]
					.filter(([, upload]) => upload.key.startsWith(prefix))
					.sort(([a, x], [b, y]) =>
						x.key < y.key ? -1 : x.key > y.key ? 1 : a < b ? -1 : 1,
					);
				const keyMarker = query.get("key-marker");
				const idMarker = query.get("upload-id-marker");
				const from =
					keyMarker === null
						? 0
						: all.findIndex(
								([id, upload]) =>
									upload.key > keyMarker ||
									(upload.key === keyMarker &&
										idMarker !== null &&
										id > idMarker),
							);
				const rest = from === -1 ? [] : all.slice(from);
				const page = rest.slice(0, fake.pageSize);
				const truncated = rest.length > page.length;
				const last = page.at(-1);
				response.writeHead(200, { "content-type": "application/xml" });
				return response.end(
					xml(
						`<ListMultipartUploadsResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Bucket>${bucket}</Bucket><Prefix>${escaped(prefix)}</Prefix><IsTruncated>${truncated}</IsTruncated>${
							truncated
								? `<NextKeyMarker>${escaped(last![1].key)}</NextKeyMarker><NextUploadIdMarker>${last![0]}</NextUploadIdMarker>`
								: ""
						}${page
							.map(
								([id, upload]) =>
									`<Upload><Key>${escaped(upload.key)}</Key><UploadId>${id}</UploadId><Initiator><ID>fake</ID></Initiator><Owner><ID>fake</ID></Owner><StorageClass>STANDARD</StorageClass><Initiated>${upload.initiated.toISOString()}</Initiated></Upload>`,
							)
							.join("")}</ListMultipartUploadsResult>`,
					),
				);
			}

			if (query.get("list-type") !== "2") return error(400, "InvalidRequest");
			const all = [...objects.keys()]
				.filter((name) => name.startsWith(prefix))
				.sort();
			const token = query.get("continuation-token");
			const rest = token === null ? all : all.filter((name) => name > token);
			const page = rest.slice(0, fake.pageSize);
			const truncated = rest.length > page.length;
			response.writeHead(200, { "content-type": "application/xml" });
			return response.end(
				xml(
					`<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Name>${bucket}</Name><Prefix>${escaped(prefix)}</Prefix><KeyCount>${page.length}</KeyCount><IsTruncated>${truncated}</IsTruncated>${
						truncated
							? `<NextContinuationToken>${escaped(page.at(-1)!)}</NextContinuationToken>`
							: ""
					}${page
						.map(
							(name) =>
								`<Contents><Key>${escaped(name)}</Key><LastModified>${objects.get(name)!.modified.toISOString()}</LastModified><ETag>&quot;x&quot;</ETag><Size>${objects.get(name)!.bytes.length}</Size><StorageClass>STANDARD</StorageClass></Contents>`,
						)
						.join("")}</ListBucketResult>`,
				),
			);
		}

		const uploadId = query.get("uploadId");

		if (method === "POST" && query.has("uploads")) {
			const id = `upload-${nextUpload++}`;
			uploads.set(id, {
				key,
				headers: metadataOf(request),
				initiated: new Date(),
				parts: new Map(),
			});
			response.writeHead(200, { "content-type": "application/xml" });
			return response.end(
				xml(
					`<InitiateMultipartUploadResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Bucket>${bucket}</Bucket><Key>${escaped(key)}</Key><UploadId>${id}</UploadId></InitiateMultipartUploadResult>`,
				),
			);
		}

		if (uploadId !== null) {
			const upload = uploads.get(uploadId);
			if (upload?.key !== key) return error(404, "NoSuchUpload");

			if (method === "PUT") {
				const number = Number(query.get("partNumber"));
				if (!(number >= 1 && number <= 10_000)) {
					return error(400, "InvalidArgument");
				}
				const etag = `"${createHash("md5").update(body).digest("hex")}"`;
				upload.parts.set(number, { bytes: body, etag, modified: new Date() });
				response.writeHead(200, { etag });
				return response.end();
			}

			if (method === "GET") {
				const numbers = [...upload.parts.keys()].sort((a, b) => a - b);
				const marker = Number(query.get("part-number-marker") ?? 0);
				const rest = numbers.filter((number) => number > marker);
				const page = rest.slice(0, fake.pageSize);
				const truncated = rest.length > page.length;
				response.writeHead(200, { "content-type": "application/xml" });
				return response.end(
					xml(
						`<ListPartsResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Bucket>${bucket}</Bucket><Key>${escaped(key)}</Key><UploadId>${uploadId}</UploadId><IsTruncated>${truncated}</IsTruncated>${
							truncated
								? `<NextPartNumberMarker>${page.at(-1)}</NextPartNumberMarker>`
								: ""
						}${page
							.map((number) => {
								const part = upload.parts.get(number)!;
								return `<Part><PartNumber>${number}</PartNumber><LastModified>${part.modified.toISOString()}</LastModified><ETag>${escaped(part.etag)}</ETag><Size>${part.bytes.length}</Size></Part>`;
							})
							.join("")}</ListPartsResult>`,
					),
				);
			}

			if (method === "DELETE") {
				uploads.delete(uploadId);
				response.writeHead(204);
				return response.end();
			}

			if (method === "POST") {
				const text = new TextDecoder().decode(body);
				const listed = Array.from(
					text.matchAll(
						/<Part><PartNumber>(\d+)<\/PartNumber><ETag>([^<]*)<\/ETag><\/Part>/g,
					),
					(match) => [Number(match[1]), match[2]!] as const,
				);
				if (
					listed.length === 0 ||
					!text.startsWith("<CompleteMultipartUpload") ||
					request.headers["content-type"] !== "application/xml"
				) {
					return error(400, "MalformedXML");
				}

				const pieces: Uint8Array[] = [];
				for (const [i, [number, etag]] of listed.entries()) {
					const part = upload.parts.get(number);
					if (number !== i + 1) return error(400, "InvalidPartOrder");
					if (part?.etag !== etag.replace(/&quot;/g, '"')) {
						return error(400, "InvalidPart");
					}
					// As S3: every part but the last is 5 MiB or more.
					if (i < listed.length - 1 && part.bytes.length < 5 * 1024 * 1024) {
						return error(400, "EntityTooSmall");
					}
					pieces.push(part.bytes);
				}

				uploads.delete(uploadId);
				objects.set(key, {
					bytes: new Uint8Array(Buffer.concat(pieces)),
					headers: upload.headers,
					// As S3: an object is as old as the beginning of its upload.
					modified: upload.initiated,
				});
				response.writeHead(200, { "content-type": "application/xml" });
				return response.end(
					xml(
						`<CompleteMultipartUploadResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Bucket>${bucket}</Bucket><Key>${escaped(key)}</Key><ETag>&quot;x-${listed.length}&quot;</ETag></CompleteMultipartUploadResult>`,
					),
				);
			}

			return error(405, "MethodNotAllowed");
		}

		if (method === "PUT") {
			const source = request.headers["x-amz-copy-source"];
			if (typeof source === "string") {
				if (failure === "copy") {
					response.writeHead(200, { "content-type": "application/xml" });
					return response.end(
						xml(
							"<Error><Code>InternalError</Code><Message>We encountered an internal error. Please try again.</Message></Error>",
						),
					);
				}

				const from = decodeURIComponent(source);
				const object = from.startsWith(`/${bucket}/`)
					? objects.get(from.slice(bucket.length + 2))
					: undefined;
				if (!object) return error(404, "NoSuchKey");
				objects.set(key, { ...object, modified: new Date() });
				response.writeHead(200, { "content-type": "application/xml" });
				return response.end(
					xml(
						`<CopyObjectResult><LastModified>${new Date().toISOString()}</LastModified><ETag>&quot;x&quot;</ETag></CopyObjectResult>`,
					),
				);
			}

			objects.set(key, {
				bytes: body,
				headers: metadataOf(request),
				modified: new Date(),
			});
			response.writeHead(200, {
				etag: `"${createHash("md5").update(body).digest("hex")}"`,
			});
			return response.end();
		}

		if (method === "DELETE") {
			objects.delete(key);
			response.writeHead(204);
			return response.end();
		}

		if (method !== "GET" && method !== "HEAD") {
			return error(405, "MethodNotAllowed");
		}

		const object = objects.get(key);
		if (!object) return error(404, "NoSuchKey");

		const headers: Record<string, string> = {
			"content-type": "binary/octet-stream",
			...object.headers,
			// Whole seconds, as a date of HTTP is.
			"last-modified": object.modified.toUTCString(),
			etag: `"${createHash("md5").update(object.bytes).digest("hex")}"`,
			"accept-ranges": "bytes",
		};

		const range = /^bytes=(\d+)-(\d+)$/.exec(request.headers.range ?? "");
		if (method === "GET" && range) {
			const start = Number(range[1]);
			const end = Math.min(Number(range[2]) + 1, object.bytes.length);
			if (start >= object.bytes.length) return error(416, "InvalidRange");
			response.writeHead(206, {
				...headers,
				"content-length": end - start,
				"content-range": `bytes ${start}-${end - 1}/${object.bytes.length}`,
			});
			return response.end(object.bytes.subarray(start, end));
		}

		response.writeHead(200, {
			...headers,
			"content-length": object.bytes.length,
		});
		response.end(method === "HEAD" ? undefined : object.bytes);
	}

	const server = createServer((request, response) => {
		handle(request, response).catch((error: unknown) => {
			response.writeHead(500);
			response.end(String(error));
		});
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	fake.endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

	return fake;
}
