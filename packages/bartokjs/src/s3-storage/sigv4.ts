// AWS Signature Version 4, for requests to S3 with the signature in the
// `Authorization` header. It uses the Web Crypto API alone, so it runs
// wherever `fetch` does.
//
// https://docs.aws.amazon.com/AmazonS3/latest/API/sig-v4-header-based-auth.html

/** Credentials that requests are signed with. */
export interface S3Credentials {
	accessKeyId: string;
	secretAccessKey: string;
	/** The session token of temporary credentials, such as a role's. */
	sessionToken?: string;
}

export interface SignedRequest {
	method: string;
	/** The host as in the URL: `host` or `host:port`. */
	host: string;
	/** The path as it is sent, with each segment encoded by `encodePath()`. */
	path: string;
	/**
	 * The query string as it is sent, created by `encodeQuery()`. An empty
	 * string for no query.
	 */
	query: string;
	/**
	 * The headers that are sent and signed, with lowercase names. `sign()`
	 * returns them with the headers that the signature requires.
	 */
	headers: Record<string, string>;
	/** The body's SHA-256 hash in hex, as `sha256Hex()` returns it. */
	payloadHash: string;
	credentials: S3Credentials;
	region: string;
	now: Date;
}

const encoder = new TextEncoder();

const ALGORITHM = "AWS4-HMAC-SHA256";
const SERVICE = "s3";

/** The SHA-256 hash of an empty payload, which most requests have. */
export const EMPTY_HASH =
	"e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

function hexOf(buffer: ArrayBuffer): string {
	let hex = "";
	for (const byte of new Uint8Array(buffer)) {
		hex += byte < 16 ? "0" + byte.toString(16) : byte.toString(16);
	}
	return hex;
}

export async function sha256Hex(data: Uint8Array | string): Promise<string> {
	return hexOf(
		await crypto.subtle.digest(
			"SHA-256",
			(typeof data === "string"
				? encoder.encode(data)
				: data) as Uint8Array<ArrayBuffer>,
		),
	);
}

async function hmac(
	key: ArrayBuffer | Uint8Array,
	data: string,
): Promise<ArrayBuffer> {
	const imported = await crypto.subtle.importKey(
		"raw",
		key as ArrayBuffer,
		{ name: "HMAC", hash: "SHA-256" },
		false,
		["sign"],
	);
	return crypto.subtle.sign("HMAC", imported, encoder.encode(data));
}

// What the signature takes for an encoded character: every byte but the
// letters, the digits and `-._~`, which is stricter than what
// `encodeURIComponent` does.
function encode(text: string): string {
	return encodeURIComponent(text).replace(
		/[!'()*]/g,
		(character) => "%" + character.charCodeAt(0).toString(16).toUpperCase(),
	);
}

/** Encodes each segment of a path for the signature. */
export function encodePath(path: string): string {
	return path.split("/").map(encode).join("/");
}

/**
 * Creates a query string from name-value pairs, in the order and the
 * encoding that the signature requires. The same string is sent and signed,
 * so the two cannot differ.
 */
export function encodeQuery(pairs: readonly (readonly [string, string])[]) {
	return pairs
		.map(([name, value]) => [encode(name), encode(value)] as const)
		.sort((a, b) =>
			a[0] < b[0]
				? -1
				: a[0] > b[0]
					? 1
					: a[1] < b[1]
						? -1
						: a[1] > b[1]
							? 1
							: 0,
		)
		.map(([name, value]) => `${name}=${value}`)
		.join("&");
}

// The key of a day is the same for every request of that day, and making
// it takes four rounds of HMAC. The last one is kept.
let lastKey: { of: string; key: Promise<ArrayBuffer> } | undefined;

function signingKey(
	secret: string,
	date: string,
	region: string,
): Promise<ArrayBuffer> {
	const of = `${secret}/${date}/${region}`;
	if (lastKey?.of === of) return lastKey.key;

	const key = (async () => {
		const day = await hmac(encoder.encode("AWS4" + secret), date);
		const inRegion = await hmac(day, region);
		const forService = await hmac(inRegion, SERVICE);
		return hmac(forService, "aws4_request");
	})();
	lastKey = { of, key };
	// One that failed is not kept.
	key.catch(() => {
		if (lastKey?.key === key) lastKey = undefined;
	});

	return key;
}

/**
 * Signs a request, and returns its headers with `host`, `x-amz-date`,
 * `x-amz-content-sha256`, the session token if there is one, and
 * `authorization` added. Every given header is signed.
 */
export async function sign(
	request: SignedRequest,
): Promise<Record<string, string>> {
	const { credentials, region } = request;
	// 20130524T000000Z
	const amzDate = request.now.toISOString().replace(/[-:]|\.\d{3}/g, "");
	const date = amzDate.slice(0, 8);

	const headers: Record<string, string> = {
		...request.headers,
		host: request.host,
		"x-amz-content-sha256": request.payloadHash,
		"x-amz-date": amzDate,
	};
	if (credentials.sessionToken) {
		headers["x-amz-security-token"] = credentials.sessionToken;
	}

	const names = Object.keys(headers).sort();
	const signedHeaders = names.join(";");
	const canonicalRequest = [
		request.method,
		request.path,
		request.query,
		// Each with its value trimmed, and its runs of spaces made one.
		...names.map(
			(name) => `${name}:${headers[name]!.trim().replace(/ +/g, " ")}`,
		),
		"",
		signedHeaders,
		request.payloadHash,
	].join("\n");

	const scope = `${date}/${region}/${SERVICE}/aws4_request`;
	const stringToSign = [
		ALGORITHM,
		amzDate,
		scope,
		await sha256Hex(canonicalRequest),
	].join("\n");

	const signature = hexOf(
		await hmac(
			await signingKey(credentials.secretAccessKey, date, region),
			stringToSign,
		),
	);

	headers.authorization = `${ALGORITHM} Credential=${credentials.accessKeyId}/${scope},SignedHeaders=${signedHeaders},Signature=${signature}`;
	return headers;
}
