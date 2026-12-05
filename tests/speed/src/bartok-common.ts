import { bartok, json, parseJson, text } from "@bartokjs/bartok";

// The three routes on Bartok, twice.

/**
 * As an app is meant to write them: the JSON route has Bartok's parser,
 * which takes a body of 1 MiB at most, wants it to say that it is JSON, and
 * leaves out keys that could change a prototype.
 */
export const app = bartok()
	.get("/", () => text("Hi"))
	.post("/json", parseJson(), (ctx) => json(ctx.body))
	.get("/id/{id}", (ctx) => {
		const name = new URLSearchParams(ctx.request.queryString).get("name");
		const response = text(`${ctx.params.id} ${name}`);
		response.headers.set("x-powered-by", "benchmark");
		return response;
	});

/**
 * Doing as little as five of the nine other servers here do: the JSON
 * route reads a body of any size, whatever it says it is, and parses it as
 * it comes. Not how an app should take a body from strangers; it is here to
 * show what the parser's care costs.
 */
export const unsafeApp = bartok()
	.get("/", () => text("Hi"))
	.post("/json", (ctx) =>
		Promise.resolve(ctx.request.text(0)).then((body) =>
			json(JSON.parse(body) as unknown),
		),
	)
	.get("/id/{id}", (ctx) => {
		const name = new URLSearchParams(ctx.request.queryString).get("name");
		const response = text(`${ctx.params.id} ${name}`);
		response.headers.set("x-powered-by", "benchmark");
		return response;
	});
