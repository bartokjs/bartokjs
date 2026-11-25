import { bartok, json, text, type BaseContext } from "@bartokjs/bartok";

// The same three routes as bartok-common.ts, with Bartok's own router.
export const app = bartok<BaseContext>()
	.get("/", () => text("Hi"))
	.post("/json", (ctx) =>
		Promise.resolve(ctx.request.text(1024 * 1024)).then((body) =>
			json(JSON.parse(body) as unknown),
		),
	)
	.get("/id/{id}", (ctx) => {
		const name = new URLSearchParams(ctx.request.queryString).get("name");
		const response = text(`${ctx.params.id} ${name}`);
		response.headers.set("x-powered-by", "benchmark");
		return response;
	});
