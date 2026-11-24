import { serve, FastResponse } from "srvx/node";

serve({
	port: 3000,
	fetch(request) {
		const url = request.url;
		const method = request.method;

		// Strip scheme + authority cheaply: split on the path's leading "/".
		// `request.url` is always absolute on incoming server requests.
		const pathStart = url.indexOf("/", url.indexOf("://") + 3);
		const queryStart = url.indexOf("?", pathStart);
		const pathname =
			queryStart === -1
				? url.slice(pathStart)
				: url.slice(pathStart, queryStart);
		const search = queryStart === -1 ? "" : url.slice(queryStart);

		if (pathname === "/" && method === "GET") {
			return new FastResponse("Hi", {
				headers: { "content-type": "text/plain;charset=UTF-8" },
			});
		}

		if (pathname === "/json" && method === "POST") {
			return request.json().then(
				(body) =>
					new FastResponse(JSON.stringify(body), {
						headers: { "content-type": "application/json" },
					}),
			);
		}

		if (pathname.startsWith("/id/") && method === "GET") {
			const id = pathname.slice(4);
			const name = new URLSearchParams(search).get("name");
			return new FastResponse(`${id} ${name}`, {
				headers: {
					"content-type": "text/plain;charset=UTF-8",
					"x-powered-by": "benchmark",
				},
			});
		}

		return new FastResponse(null, { status: 404 });
	},
});
