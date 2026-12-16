// A client for Redis or Valkey that is enough for the tests of the store,
// so that they need no library: it speaks the protocol (RESP 2) over a
// socket, and spells a script as `ioredis` does.
import { connect, type Socket } from "node:net";

type Reply = string | number | null | Reply[];

export interface RespClient {
	eval(
		script: string,
		numberOfKeys: number,
		...keysAndArguments: string[]
	): Promise<unknown>;
	evalsha: true;
	del(key: string): Promise<unknown>;
	send(...command: string[]): Promise<Reply>;
	close(): void;
}

export function respClient(host: string, port: number): Promise<RespClient> {
	return new Promise((resolve, reject) => {
		const socket: Socket = connect(port, host);
		const waiting: {
			resolve: (reply: Reply) => void;
			reject: (error: Error) => void;
		}[] = [];
		let buffered = Buffer.alloc(0);

		// One reply from `at`, or nothing when it is not all there yet.
		function read(at: number): { reply: Reply | Error; next: number } | null {
			const end = buffered.indexOf("\r\n", at);
			if (end === -1) return null;
			const line = buffered.toString("utf8", at + 1, end);
			const next = end + 2;

			switch (buffered[at]) {
				case 43: // +
					return { reply: line, next };
				case 45: // -
					return { reply: new Error(line), next };
				case 58: // :
					return { reply: Number(line), next };
				case 36: {
					// $
					const length = Number(line);
					if (length === -1) return { reply: null, next };
					if (buffered.length < next + length + 2) return null;
					return {
						reply: buffered.toString("utf8", next, next + length),
						next: next + length + 2,
					};
				}
				case 42: {
					// *
					const count = Number(line);
					if (count === -1) return { reply: null, next };
					const items: Reply[] = [];
					let from = next;
					for (let i = 0; i < count; i++) {
						const item = read(from);
						if (item === null) return null;
						if (item.reply instanceof Error) return item;
						items.push(item.reply);
						from = item.next;
					}

					return { reply: items, next: from };
				}
				default:
					return { reply: new Error(`Not a reply: ${line}`), next };
			}
		}

		socket.on("data", (chunk) => {
			buffered = Buffer.concat([buffered, chunk]);
			for (;;) {
				const got = read(0);
				if (got === null) return;
				buffered = buffered.subarray(got.next);
				const asked = waiting.shift();
				if (got.reply instanceof Error) asked?.reject(got.reply);
				else asked?.resolve(got.reply);
			}
		});

		const send = (...command: string[]): Promise<Reply> =>
			new Promise((resolve, reject) => {
				waiting.push({ resolve, reject });
				let text = `*${command.length}\r\n`;
				for (const part of command) {
					text += `$${Buffer.byteLength(part)}\r\n${part}\r\n`;
				}

				socket.write(text);
			});

		socket.once("error", reject);
		socket.once("connect", () => {
			resolve({
				eval: (script, numberOfKeys, ...rest) =>
					send("EVAL", script, String(numberOfKeys), ...rest),
				evalsha: true,
				del: (key) => send("DEL", key),
				send,
				close: () => socket.destroy(),
			});
		});
	});
}
