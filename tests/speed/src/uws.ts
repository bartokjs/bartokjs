import uWS from "uWebSockets.js";

// The three routes on uWebSockets.js itself, with its own router.
uWS
	.App()
	.get("/", (res) => {
		res.writeHeader("content-type", "text/plain;charset=UTF-8");
		res.end("Hi");
	})
	.post("/json", (res) => {
		let gone = false;
		res.onAborted(() => {
			gone = true;
		});

		const chunks: Buffer[] = [];
		res.onData((chunk, isLast) => {
			if (!isLast) {
				// The memory is the library's again when this returns.
				chunks.push(Buffer.from(chunk.slice(0)));
				return;
			}

			const body =
				chunks.length === 0
					? Buffer.from(chunk).toString()
					: Buffer.concat([...chunks, Buffer.from(chunk)]).toString();
			if (gone) return;

			res.cork(() => {
				res.writeHeader("content-type", "application/json");
				res.end(JSON.stringify(JSON.parse(body)));
			});
		});
	})
	.get("/id/:id", (res, req) => {
		const id = req.getParameter(0);
		const name = new URLSearchParams(req.getQuery()).get("name");

		res.writeHeader("content-type", "text/plain;charset=UTF-8");
		res.writeHeader("x-powered-by", "benchmark");
		res.end(`${id} ${name}`);
	})
	.listen(3000, () => {});
