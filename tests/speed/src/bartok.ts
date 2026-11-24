import { createServer } from "node:http";
import { compose, json, text, type BaseContext } from "@bartokjs/bartok";
import { createNodeListener } from "@bartokjs/bartok/node";

// There is no router yet, so the three routes are told apart by hand.
const handler = compose<BaseContext>().createHandler(
	({ request }) => {
		const { path, method } = request;

		if (path === "/") {
			if (method !== "GET") return methodNotAllowed();
			return text("Hi");
		}

		if (path === "/json") {
			if (method !== "POST") return methodNotAllowed();
			return Promise.resolve(request.text(1024 * 1024)).then((body) =>
				json(JSON.parse(body) as unknown),
			);
		}

		if (path.startsWith("/id/")) {
			if (method !== "GET") return methodNotAllowed();
			const id = path.slice(4);
			const name = new URLSearchParams(request.queryString).get("name");
			const response = text(`${id} ${name}`);
			response.headers.set("x-powered-by", "benchmark");
			return response;
		}

		return text("Not Found", { status: 404 });
	},
	{ baseKeys: ["request"] },
);

function methodNotAllowed() {
	return text("Method Not Allowed", { status: 405 });
}

createServer(createNodeListener(handler)).listen(3000);
