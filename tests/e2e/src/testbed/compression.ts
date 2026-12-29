// Asks a testbed what it, or what stands in front of it, compresses by
// itself: `node src/testbed/compression.ts <origin>`, where the origin is
// what `TEST_HOST` is for the tests. With `--http1` after it, over HTTP/1.1
// even where the server speaks HTTP/2.
//
// It prints a table, for the readme: what came for each path of the app's
// `/compress` and each `Accept-Encoding`. The bytes are those of the body
// as it was sent, and the two times are when its first piece and its end
// came, counted from the first byte of the request's connection: a body in
// pieces that a platform holds to its end has both at the end.
//
// It is no test, since nothing here depends on what a platform does there.
import { request as requestHttp } from "node:http";
import { connect as connectHttp2 } from "node:http2";
import { request as requestHttps } from "node:https";
import { connect as connectTls } from "node:tls";

const BROWSER = "gzip, deflate, br, zstd";

// The paths, each with what the client says that it accepts: nothing at
// all, one encoding, or what a browser says.
const ASKED: [path: string, accepts: (string | undefined)[]][] = [
	["/compress/json", [undefined, "gzip", "br", "zstd", BROWSER]],
	["/compress/html", [undefined, BROWSER]],
	["/compress/small", [BROWSER]],
	["/compress/created", [BROWSER]],
	["/compress/no-transform", [BROWSER]],
	["/compress/etag", [undefined, BROWSER]],
	["/compress/hint", [undefined, BROWSER]],
	["/compress/encoded", [undefined, "br", BROWSER]],
	["/compress/stream", [undefined, BROWSER]],
	["/compress/events", [undefined, BROWSER]],
	// Bytes of a type that is no text.
	["/large?size=300000", [BROWSER]],
];

interface Answer {
	status: number;
	headers: Record<string, string | string[] | undefined>;
	bytes: number;
	pieces: number;
	first: number;
	end: number;
}

// Counts a body as it comes, without decoding it.
function counted(
	started: number,
	body: NodeJS.ReadableStream,
	done: (counts: Pick<Answer, "bytes" | "pieces" | "first" | "end">) => void,
): void {
	let bytes = 0;
	let pieces = 0;
	let first: number | undefined;

	body.on("data", (chunk: Buffer) => {
		first ??= performance.now() - started;
		bytes += chunk.length;
		pieces++;
	});
	body.on("end", () => {
		const end = performance.now() - started;
		done({ bytes, pieces, first: first ?? end, end });
	});
}

function overHttp1(url: URL, headers: Record<string, string>): Promise<Answer> {
	return new Promise((resolve, reject) => {
		const started = performance.now();
		const request = (url.protocol === "https:" ? requestHttps : requestHttp)(
			url,
			// A connection for each request, so that every time has the same
			// beginning.
			{ headers, agent: false },
			(response) => {
				response.on("error", reject);
				counted(started, response, (counts) => {
					resolve({
						status: response.statusCode ?? 0,
						headers: response.headers,
						...counts,
					});
				});
			},
		);

		request.on("error", reject);
		request.end();
	});
}

function overHttp2(url: URL, headers: Record<string, string>): Promise<Answer> {
	return new Promise((resolve, reject) => {
		const started = performance.now();
		const session = connectHttp2(url.origin);
		session.on("error", reject);

		const stream = session.request({
			":path": url.pathname + url.search,
			...headers,
		});
		let answered: Record<string, string | string[] | undefined> = {};

		stream.on("response", (received) => {
			answered = received;
		});
		stream.on("error", reject);
		counted(started, stream, (counts) => {
			session.close();
			resolve({
				status: Number(answered[":status"]),
				headers: answered,
				...counts,
			});
		});
		stream.end();
	});
}

// Whether a server speaks HTTP/2, which it says while the connection is
// made.
function speaksHttp2(url: URL): Promise<boolean> {
	if (url.protocol !== "https:") return Promise.resolve(false);

	return new Promise((resolve, reject) => {
		const socket = connectTls(
			{
				host: url.hostname,
				port: Number(url.port || 443),
				servername: url.hostname,
				ALPNProtocols: ["h2", "http/1.1"],
			},
			() => {
				resolve(socket.alpnProtocol === "h2");
				socket.destroy();
			},
		);
		socket.on("error", reject);
	});
}

const origin = process.argv[2];
if (!origin) {
	throw new Error("Usage: node src/testbed/compression.ts <origin> [--http1]");
}

const http2 =
	!process.argv.includes("--http1") && (await speaksHttp2(new URL(origin)));
const ask = http2 ? overHttp2 : overHttp1;

const header = (answer: Answer, name: string) => {
	const value = answer.headers[name];
	return value === undefined ? "" : String(value);
};

const rows: string[][] = [
	[
		"Path",
		"Accepts",
		"Status",
		"Encoding",
		"Bytes",
		"Length",
		"ETag",
		"Vary",
		"Cache-Control",
		"First (ms)",
		"End (ms)",
		"Pieces",
	],
];

for (const [path, accepts] of ASKED) {
	for (const accept of accepts) {
		const answer = await ask(
			new URL(path, origin),
			accept === undefined ? {} : { "accept-encoding": accept },
		);

		rows.push([
			path,
			accept === undefined ? "" : accept === BROWSER ? "a browser's" : accept,
			String(answer.status),
			header(answer, "content-encoding"),
			String(answer.bytes),
			header(answer, "content-length"),
			header(answer, "etag"),
			header(answer, "vary"),
			header(answer, "cache-control"),
			answer.first.toFixed(0),
			answer.end.toFixed(0),
			String(answer.pieces),
		]);
	}
}

const widths = rows[0]!.map((_, column) =>
	Math.max(...rows.map((row) => row[column]!.length)),
);
const line = (row: string[]) =>
	`| ${row.map((cell, column) => cell.padEnd(widths[column]!)).join(" | ")} |\n`;

process.stdout.write(
	`${origin}, over HTTP/${http2 ? "2" : "1.1"}, on ${new Date().toISOString().slice(0, 10)}\n\n`,
);
process.stdout.write(line(rows[0]!));
process.stdout.write(line(widths.map((width) => "-".repeat(width))));
for (const row of rows.slice(1)) process.stdout.write(line(row));
