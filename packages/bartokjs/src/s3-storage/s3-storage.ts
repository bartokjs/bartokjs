import type { Awaitable } from "../composer.ts";
import type { FileStorage, StoreInfo } from "../multipart/file-storage.ts";
import { StoredFile } from "../multipart/stored-file.ts";
import {
	EMPTY_HASH,
	encodePath,
	encodeQuery,
	sha256Hex,
	sign,
	type S3Credentials,
} from "./sigv4.ts";

export interface S3StorageOptions {
	/** The name of the bucket. */
	bucket: string;
	/**
	 * The region that requests are signed for: the bucket's region on AWS,
	 * `auto` on Cloudflare R2, and the server's configured region elsewhere
	 * (by default, `us-east-1` on MinIO).
	 */
	region: string;
	/**
	 * The service's URL, without the bucket, such as `http://localhost:9000`
	 * or `https://<account>.r2.cloudflarestorage.com`. By default, the AWS
	 * endpoint for the region. The bucket is the first segment of every
	 * request's path.
	 */
	endpoint?: string;
	/**
	 * The credentials that requests are signed with, or a function that
	 * returns them. The function is called for each request, for credentials
	 * that change, such as a role's temporary credentials.
	 */
	credentials: S3Credentials | (() => Awaitable<S3Credentials>);
	/**
	 * The prefix of the kept files' object keys, such as `uploads/`. By
	 * default, none.
	 */
	prefix?: string;
	/**
	 * The prefix of a file's object key until the file is kept. By default,
	 * `tmp/` after `prefix`.
	 */
	temporaryPrefix?: string;
	/**
	 * Size of the parts of a multipart upload, in bytes, which is also how
	 * much of a file is in memory while it is stored. By default, 8 MiB.
	 * Must be at least 5 MiB, the minimum part size of S3. A file that is
	 * not larger is sent in a single request.
	 */
	partSize?: number;
	/**
	 * Number of times that a request is retried after the service responds
	 * with a status code of 500 or above, or cannot be reached. By default,
	 * 2.
	 */
	retries?: number;
	/**
	 * The `fetch` function that sends the requests. By default, the
	 * runtime's `fetch`.
	 */
	fetch?: (url: string, init: RequestInit) => Promise<Response>;
	/**
	 * Reports an error that cannot be thrown to a caller: a failure to remove
	 * the part of a file whose stream failed, or the temporary copy of a kept
	 * file. By default, `console.error`.
	 */
	onUnhandledError?: (error: unknown) => void;
}

/** Error for a request that the service rejected. */
export class S3Error extends Error {
	/** The response's status code. */
	readonly status: number;
	/** The error code that the service returned, such as `NoSuchKey`. */
	readonly code: string | undefined;

	constructor(
		what: string,
		status: number,
		code: string | undefined,
		message: string | undefined,
	) {
		super(
			`S3 answered ${status}${code ? ` ${code}` : ""} when asked to ${what}${message ? `: ${message}` : ""}`,
		);
		this.name = "S3Error";
		this.status = status;
		this.code = code;
	}
}

// A key is what `crypto.randomUUID()` gives. A key that comes from outside
// is checked against this before it is made the key of an object.
const KEY = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

// An entity tag as a header has it, weak or not.
const ETAG = /^(?:W\/)?"[^"]*"$/;

const HOUR = 60 * 60 * 1000;
const MIN_PART_SIZE = 5 * 1024 * 1024;
const DEFAULT_PART_SIZE = 8 * 1024 * 1024;
const MAX_PARTS = 10_000;
// S3 takes 2 KB of metadata for an object. A name is at most 255 bytes on a
// file system, which is 765 when each is encoded.
const MAX_NAME_BYTES = 1024;
const MAX_TYPE_BYTES = 255;
// A half of a pair by itself, which cannot be encoded. Written as a range
// and not as `\p{Cs}`: the engine of Fastly Compute has no such class (see
// `multipart/safe-file-name.ts`).
const LONE_SURROGATE = /[\ud800-\udfff]/gu;

/**
 * Creates a storage that stores files in an S3 bucket, or in a bucket of an
 * S3-compatible service, such as Cloudflare R2 or MinIO. It requires only
 * `fetch` and the Web Crypto API.
 *
 * ```ts
 * const uploads = s3Storage({
 * 	bucket: "my-app",
 * 	region: "eu-central-1",
 * 	credentials: { accessKeyId, secretAccessKey },
 * 	prefix: "uploads/",
 * });
 * ```
 *
 * A file is stored under the temporary prefix, with a key that the storage
 * generates, a UUID. `keep()` copies the object to `prefix` and deletes the
 * temporary one, because S3 cannot rename an object. A file's name and type
 * are in its object's metadata.
 *
 * `sweep()` removes the files that a crashed program left under the
 * temporary prefix. The bucket can do the same instead, with a lifecycle
 * rule that expires the objects under the temporary prefix after a day,
 * and aborts incomplete multipart uploads.
 */
export function s3Storage(options: S3StorageOptions): FileStorage {
	const {
		bucket,
		region,
		prefix = "",
		temporaryPrefix = prefix + "tmp/",
		partSize = DEFAULT_PART_SIZE,
		retries = 2,
	} = options;

	if (partSize < MIN_PART_SIZE) {
		throw new RangeError(
			`The S3 storage's partSize is ${partSize}, and S3 requires every part except the last to be at least ${MIN_PART_SIZE} bytes`,
		);
	}

	const endpoint = new URL(
		options.endpoint ?? `https://s3.${region}.amazonaws.com`,
	);
	const origin = endpoint.origin;
	const host = endpoint.host;
	// The bucket, as every path begins.
	const root = `${endpoint.pathname.replace(/\/+$/, "")}/${bucket}`;

	const given = options.credentials;
	const credentials = typeof given === "function" ? given : () => given;
	const fetcher = options.fetch ?? ((url, init) => fetch(url, init));
	const report =
		options.onUnhandledError ?? ((error: unknown) => console.error(error));

	// One request, signed. `objectKey` is empty for the bucket itself.
	async function send(
		method: string,
		objectKey: string,
		pairs: readonly (readonly [string, string])[] = [],
		headers: Record<string, string> = {},
		body?: Uint8Array | string,
	): Promise<Response> {
		const path = encodePath(objectKey ? `${root}/${objectKey}` : root);
		const query = encodeQuery(pairs);
		const url = origin + path + (query ? "?" + query : "");
		const payloadHash = body === undefined ? EMPTY_HASH : await sha256Hex(body);

		for (let attempt = 0; ; attempt++) {
			// Signed again for each try: a signature is good for minutes.
			const signed = await sign({
				method,
				host,
				path,
				query,
				headers,
				payloadHash,
				credentials: await credentials(),
				region,
				now: new Date(),
			});
			// `fetch` says the host itself, from the URL.
			delete signed.host;

			let response;
			try {
				response = await fetcher(url, {
					method,
					headers: signed,
					body: body as Uint8Array<ArrayBuffer> | string | undefined,
				});
			} catch (error) {
				if (attempt >= retries) throw error;
				await pause(attempt);
				continue;
			}

			if (response.status < 500 || attempt >= retries) return response;

			await response.arrayBuffer().catch(() => {});
			await pause(attempt);
		}
	}

	// A request whose answer has nothing to read but for its headers.
	async function done(
		what: string,
		sending: Promise<Response>,
	): Promise<Response> {
		const response = await sending;
		if (!response.ok) throw await failureOf(what, response);
		await response.arrayBuffer();
		return response;
	}

	// A request whose answer is XML. S3 can say 200 and then that it failed,
	// for what takes long: a copy, and the completion of an upload.
	async function xmlOf(what: string, sending: Promise<Response>) {
		const response = await sending;
		if (!response.ok) throw await failureOf(what, response);
		const xml = await response.text();
		if (/^\s*(?:<\?xml[^>]*>\s*)?<Error>/.test(xml)) {
			throw new S3Error(what, 200, tagOf(xml, "Code"), tagOf(xml, "Message"));
		}
		return xml;
	}

	async function removeObject(objectKey: string): Promise<void> {
		// Not there is not an error: S3 answers 204 for it too.
		await done("remove a file", send("DELETE", objectKey));
	}

	async function abortUpload(objectKey: string, uploadId: string) {
		await done(
			"abort an upload",
			send("DELETE", objectKey, [["uploadId", uploadId]]),
		);
	}

	async function uploadPart(
		objectKey: string,
		uploadId: string,
		number: number,
		bytes: Uint8Array,
	): Promise<string> {
		const response = await done(
			"store a part of a file",
			send(
				"PUT",
				objectKey,
				[
					["partNumber", String(number)],
					["uploadId", uploadId],
				],
				{},
				bytes,
			),
		);
		const etag = response.headers.get("etag");
		if (!etag) {
			throw new S3Error(
				"store a part of a file",
				response.status,
				undefined,
				"The answer has no ETag",
			);
		}
		return etag;
	}

	async function* read(
		objectKey: string,
		start: number,
		end: number,
	): AsyncGenerator<Uint8Array> {
		const response = await send("GET", objectKey, [], {
			range: `bytes=${start}-${end - 1}`,
		});
		// The range, and not the whole of it.
		if (response.status !== 206) {
			if (response.ok) await response.body?.cancel();
			throw response.ok
				? new S3Error(
						"read a range of a file",
						response.status,
						undefined,
						"The answer is not the range that was asked for",
					)
				: await failureOf("read a file", response);
		}

		const reader = response.body!.getReader();
		try {
			for (;;) {
				const { done: over, value } = await reader.read();
				if (over) return;
				yield value;
			}
		} finally {
			// For what stopped reading before the end.
			await reader.cancel().catch(() => {});
		}
	}

	// When the last part of an upload came: empty for one without parts,
	// and nothing for an upload that is not there any more.
	async function lastPartOf(
		objectKey: string,
		uploadId: string,
	): Promise<string | undefined> {
		let last = "";
		let marker: string | undefined;
		do {
			const pairs: [string, string][] = [["uploadId", uploadId]];
			if (marker) pairs.push(["part-number-marker", marker]);
			const response = await send("GET", objectKey, pairs);
			if (response.status === 404) {
				await response.arrayBuffer();
				return undefined;
			}

			const xml = await xmlOf(
				"list the parts of an upload",
				Promise.resolve(response),
			);
			last = tagOf(blocksOf(xml, "Part").at(-1) ?? "", "LastModified") ?? last;
			marker =
				tagOf(xml, "IsTruncated") === "true"
					? tagOf(xml, "NextPartNumberMarker")
					: undefined;
		} while (marker);

		return last;
	}

	function fileOf(
		key: string,
		name: string,
		type: string | undefined,
		size: number,
		lastModified: number,
		kept: boolean,
		etag?: string,
	): StoredFile {
		let objectKey = (kept ? prefix : temporaryPrefix) + key;

		return new StoredFile({
			key,
			name,
			type,
			size,
			lastModified,
			etag,
			kept,
			// The object of the moment that the content is asked for.
			open: (start, end) => read(objectKey, start, end),
			async keep() {
				const from = objectKey;
				const to = prefix + key;
				await xmlOf(
					"keep a file",
					send("PUT", to, [], {
						"x-amz-copy-source": encodePath(`/${bucket}/${from}`),
					}),
				);
				objectKey = to;
				kept = true;
				// It is kept now. What is left is for the sweep, if this fails.
				await removeObject(from).catch(report);
			},
			remove: () => removeObject(objectKey),
		});
	}

	return {
		async store(content, info) {
			const key = crypto.randomUUID();
			const objectKey = temporaryPrefix + key;
			const { name, headers } = metadataOf(info);

			let pending: Uint8Array[] = [];
			let pendingSize = 0;
			let size = 0;
			let uploadId: string | undefined;
			const etags: string[] = [];

			// Sends what is pending as the next part, and begins the upload
			// before the first one.
			const sendPart = async () => {
				uploadId ??= tagOf(
					await xmlOf(
						"begin an upload",
						send("POST", objectKey, [["uploads", ""]], headers),
					),
					"UploadId",
				);
				if (uploadId === undefined) {
					throw new S3Error(
						"begin an upload",
						200,
						undefined,
						"The answer has no UploadId",
					);
				}
				if (etags.length === MAX_PARTS) {
					throw new RangeError(
						`The file is larger than ${MAX_PARTS} parts of ${partSize} bytes, and S3 accepts no more parts: give the S3 storage a larger partSize`,
					);
				}

				etags.push(
					await uploadPart(
						objectKey,
						uploadId,
						etags.length + 1,
						joined(pending, pendingSize),
					),
				);
				pending = [];
				pendingSize = 0;
			};

			try {
				for await (const chunk of content) {
					size += chunk.length;
					// Every part but the last is of the part size, to the byte:
					// some services take nothing else. A part is sent before more
					// is read, so one part is in memory.
					for (let offset = 0; offset < chunk.length;) {
						const taken = Math.min(
							chunk.length - offset,
							partSize - pendingSize,
						);
						// A copy: it is held while more comes, and what gave the
						// chunk may use it again.
						pending.push(chunk.slice(offset, offset + taken));
						pendingSize += taken;
						offset += taken;
						if (pendingSize === partSize) await sendPart();
					}
				}

				if (uploadId === undefined) {
					await done(
						"store a file",
						send("PUT", objectKey, [], headers, joined(pending, pendingSize)),
					);
				} else {
					if (pendingSize > 0) await sendPart();

					await xmlOf(
						"complete an upload",
						send(
							"POST",
							objectKey,
							[["uploadId", uploadId]],
							{ "content-type": "application/xml" },
							`<CompleteMultipartUpload xmlns="http://s3.amazonaws.com/doc/2006-03-01/">${etags
								.map(
									(etag, i) =>
										`<Part><PartNumber>${i + 1}</PartNumber><ETag>${escaped(etag)}</ETag></Part>`,
								)
								.join("")}</CompleteMultipartUpload>`,
						),
					);
				}
			} catch (error) {
				// The parts that were sent are held by the service, and paid
				// for, until the upload is aborted.
				if (uploadId !== undefined) {
					await abortUpload(objectKey, uploadId).catch(report);
				}
				throw error;
			}

			return fileOf(key, name, info.type, size, Date.now(), false);
		},

		async get(key) {
			if (!KEY.test(key)) return undefined;

			const response = await send("HEAD", prefix + key);
			if (response.status === 404) return undefined;
			if (!response.ok) throw await failureOf("look for a file", response);

			const said = response.headers;
			const modified = Date.parse(said.get("last-modified") ?? "");
			// What is no entity tag is not sent on as one.
			const etag = said.get("etag");
			return fileOf(
				key,
				decoded(said.get("x-amz-meta-name") ?? ""),
				decoded(said.get("x-amz-meta-type") ?? ""),
				Number(said.get("content-length")),
				Number.isNaN(modified) ? Date.now() : modified,
				true,
				etag !== null && ETAG.test(etag) ? etag : undefined,
			);
		},

		async remove(key) {
			if (!KEY.test(key)) return;
			await removeObject(prefix + key);
		},

		async sweep(olderThan = HOUR) {
			const before = Date.now() - olderThan;
			const old = (said: string | undefined) =>
				Date.parse(said ?? "") <= before;
			let count = 0;

			// The files.
			let token: string | undefined;
			do {
				const pairs: [string, string][] = [
					["list-type", "2"],
					["prefix", temporaryPrefix],
				];
				if (token) pairs.push(["continuation-token", token]);
				const xml = await xmlOf("list the files", send("GET", "", pairs));

				for (const item of blocksOf(xml, "Contents")) {
					const objectKey = tagOf(item, "Key");
					// What is not the storage's own is left alone.
					if (
						!objectKey?.startsWith(temporaryPrefix) ||
						!KEY.test(objectKey.slice(temporaryPrefix.length)) ||
						!old(tagOf(item, "LastModified"))
					) {
						continue;
					}

					await removeObject(objectKey);
					count++;
				}

				token =
					tagOf(xml, "IsTruncated") === "true"
						? tagOf(xml, "NextContinuationToken")
						: undefined;
			} while (token);

			// The uploads in parts that were begun and neither completed nor
			// aborted.
			let keyMarker: string | undefined;
			let uploadIdMarker: string | undefined;
			do {
				const pairs: [string, string][] = [
					["uploads", ""],
					["prefix", temporaryPrefix],
				];
				if (keyMarker) pairs.push(["key-marker", keyMarker]);
				if (uploadIdMarker) pairs.push(["upload-id-marker", uploadIdMarker]);
				const xml = await xmlOf("list the uploads", send("GET", "", pairs));

				for (const item of blocksOf(xml, "Upload")) {
					const objectKey = tagOf(item, "Key");
					const uploadId = tagOf(item, "UploadId");
					if (
						!objectKey?.startsWith(temporaryPrefix) ||
						!KEY.test(objectKey.slice(temporaryPrefix.length)) ||
						uploadId === undefined ||
						!old(tagOf(item, "Initiated"))
					) {
						continue;
					}

					// An upload that is still going is as young as its last
					// part. A status is what it has when it is not: `undefined`
					// for one that was completed or aborted since.
					const state = await lastPartOf(objectKey, uploadId);
					if (state === undefined || (state !== "" && !old(state))) continue;

					await abortUpload(objectKey, uploadId);
					count++;
				}

				const more = tagOf(xml, "IsTruncated") === "true";
				keyMarker = more ? tagOf(xml, "NextKeyMarker") : undefined;
				uploadIdMarker = more ? tagOf(xml, "NextUploadIdMarker") : undefined;
			} while (keyMarker);

			return count;
		},
	};
}

// The name and the type of a file as metadata of its object: each encoded as
// a part of a URL is, which a header takes whatever is in the name.
function metadataOf(info: StoreInfo): {
	name: string;
	headers: Record<string, string>;
} {
	const headers: Record<string, string> = {};

	// A name is cut to what the metadata has room for, which no name of a
	// file on a disk is over.
	let name = info.name.replace(LONE_SURROGATE, "�");
	let encoded = encodeURIComponent(name);
	if (encoded.length > MAX_NAME_BYTES) {
		let size = 0;
		let end = 0;
		for (const character of name) {
			size += encodeURIComponent(character).length;
			if (size > MAX_NAME_BYTES) break;
			end += character.length;
		}
		name = name.slice(0, end);
		encoded = encodeURIComponent(name);
	}
	if (encoded) headers["x-amz-meta-name"] = encoded;

	const type = info.type ?? "";
	if (type) {
		const encodedType = encodeURIComponent(type.replace(LONE_SURROGATE, "�"));
		if (encodedType.length <= MAX_TYPE_BYTES) {
			headers["x-amz-meta-type"] = encodedType;
			// Also as the type of the object, for what serves the bucket
			// without this program, when it is one that a header takes.
			if (/^[\x21-\x7e]+(?: [\x21-\x7e]+)*$/.test(type)) {
				headers["content-type"] = type;
			}
		}
	}

	return { name, headers };
}

function decoded(value: string): string {
	try {
		return decodeURIComponent(value);
	} catch {
		// Not this storage's.
		return value;
	}
}

function joined(chunks: Uint8Array[], size: number): Uint8Array {
	if (chunks.length === 1) return chunks[0]!;

	const bytes = new Uint8Array(size);
	let offset = 0;
	for (const chunk of chunks) {
		bytes.set(chunk, offset);
		offset += chunk.length;
	}
	return bytes;
}

// Longer each time, and not the same for two that failed together.
function pause(attempt: number): Promise<void> {
	return new Promise((resolve) =>
		setTimeout(resolve, 100 * 4 ** attempt * (0.5 + Math.random())),
	);
}

async function failureOf(what: string, response: Response): Promise<S3Error> {
	const xml = await response.text().catch(() => "");
	return new S3Error(
		what,
		response.status,
		tagOf(xml, "Code"),
		tagOf(xml, "Message"),
	);
}

// The answers of S3 are XML of a few known shapes, without attributes on
// what is read here and without an element inside one of its own name.

const ENTITIES: Record<string, string> = {
	amp: "&",
	lt: "<",
	gt: ">",
	quot: '"',
	apos: "'",
};

function unescaped(text: string): string {
	return text.replace(
		/&(?:#x([0-9a-f]+)|#([0-9]+)|([a-z]+));/gi,
		(all, hex, decimal, name) =>
			hex !== undefined
				? String.fromCodePoint(parseInt(hex as string, 16))
				: decimal !== undefined
					? String.fromCodePoint(Number(decimal))
					: (ENTITIES[name as string] ?? (all as string)),
	);
}

function escaped(text: string): string {
	return text.replace(/[&<>]/g, (character) =>
		character === "&" ? "&amp;" : character === "<" ? "&lt;" : "&gt;",
	);
}

function tagOf(xml: string, name: string): string | undefined {
	const match = new RegExp(`<${name}>([^<]*)</${name}>`).exec(xml);
	return match ? unescaped(match[1]!) : undefined;
}

function blocksOf(xml: string, name: string): string[] {
	return Array.from(
		xml.matchAll(new RegExp(`<${name}>(.*?)</${name}>`, "gs")),
		(match) => match[1]!,
	);
}
