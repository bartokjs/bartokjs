/* eslint-disable no-console */
// A client for the WebSocket benchmark, run with Bun, whose client is the
// fastest of those at hand. Several of these load one server.
//
//   bun run client.ts <url> <echo|room> <connections> <bytes> <text|bytes> <depth> <warmup> <seconds>
//
// It says `ready` when its connections are open and starts when it is told
// to (a line on its input), so that all the clients start together. Then
// it counts what arrives after the warm-up, and says how much that was.
//
// - echo: each connection sends `depth` messages, and one more for each
//   that came back. With a depth of 1 a server reads and writes once for a
//   message, which is most of the work; with more, messages come and go
//   several at a time, and what is done for each one shows.
// - room: the first connection sends a message, and the next one when it
//   got its own back. Every connection counts what it gets, which is what
//   everybody in the room sent.
const [
	url,
	mode,
	connectionsArg,
	bytesArg,
	kind,
	depthArg,
	warmupArg,
	secondsArg,
] = process.argv.slice(2);
const connections = Number(connectionsArg);
const bytes = Number(bytesArg);
const depth = Number(depthArg);
const warmup = Number(warmupArg) * 1000;
const seconds = Number(secondsArg) * 1000;

// What tells a message of this client's from another's, in a room.
const mine = `${process.pid}:`;
const words = mine.padEnd(bytes, "x");
const message = kind === "bytes" ? new TextEncoder().encode(words) : words;

let counting = false;
let received = 0;
let lost = 0;
let done = false;

const sockets = await Promise.all(
	Array.from({ length: connections }, (_, index) => {
		return new Promise<WebSocket>((resolve, reject) => {
			const socket = new WebSocket(url!);
			socket.binaryType = "arraybuffer";
			socket.onopen = () => resolve(socket);
			socket.onerror = () => reject(new Error(`Could not connect to ${url}`));
			socket.onclose = () => {
				if (!done) lost++;
			};

			const sends = mode === "echo" || index === 0;
			socket.onmessage = (event) => {
				if (counting) received++;
				if (!sends || done) return;
				if (mode === "echo") {
					socket.send(message);
					return;
				}

				// In a room, only what this one sent asks for the next.
				const data = event.data as string | ArrayBuffer;
				const own =
					typeof data === "string"
						? data.startsWith(mine)
						: new TextDecoder()
								.decode(new Uint8Array(data, 0, mine.length))
								.startsWith(mine);
				if (own) socket.send(message);
			};
		});
	}),
);

console.log("ready");
await new Promise((resolve) => process.stdin.once("data", resolve));

for (const [index, socket] of sockets.entries()) {
	if (mode === "echo") {
		for (let i = 0; i < depth; i++) socket.send(message);
	} else if (index === 0) {
		socket.send(message);
	}
}

await Bun.sleep(warmup);
counting = true;
await Bun.sleep(seconds);
counting = false;
done = true;

console.log(JSON.stringify({ received, lost }));
process.exit(0);
