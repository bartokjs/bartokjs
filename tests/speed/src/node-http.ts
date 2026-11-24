import { createServer } from "node:http";
import type { Readable } from "node:stream";

createServer((req, res) => {
	const [pathname, search] = split(req.url ?? "/");
	const method = req.method;

	if (pathname === "/" && method === "GET") {
		res.setHeader("content-type", "text/plain;charset=UTF-8");
		return res.end("Hi");
	}

	if (pathname === "/json" && method === "POST") {
		return readAll(req)
			.then((buffer) => {
				const json = JSON.parse(buffer.toString());
				res.setHeader("content-type", "application/json");
				res.end(JSON.stringify(json));
			})
			.catch((error) => {
				console.error(error);
				res.statusCode = 500;
				res.end("Internal Server Error");
			});
	}

	if (pathname.startsWith("/id/") && method === "GET") {
		const id = pathname.slice(4);
		const name = new URLSearchParams(search).get("name");

		res.setHeader("content-type", "text/plain;charset=UTF-8");
		res.setHeader("x-powered-by", "benchmark");
		return res.end(`${id} ${name}`);
	}

	res.statusCode = 404;
	res.end();
}).listen(3000);

function split(href: string): [path: string, search: string] {
	const questionMarkIndex = href.indexOf("?");
	if (questionMarkIndex < 0) {
		return [href, ""];
	}

	return [href.slice(0, questionMarkIndex), href.slice(questionMarkIndex)];
}

function readAll(readable: Readable): Promise<Buffer> {
	return new Promise((resolve, reject) => {
		const chunks: Buffer[] = [];

		function onData(chunk: Buffer) {
			chunks.push(chunk);
		}

		function onError(err: Error) {
			readable.off("data", onData).off("end", onEnd);
			reject(err);
		}

		function onEnd() {
			readable.off("data", onData).off("error", onError);
			resolve(Buffer.concat(chunks));
		}

		readable.on("data", onData).once("end", onEnd).once("error", onError);
	});
}
