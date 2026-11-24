import { Application, Router } from "@oak/oak";

const app = new Application();
const router = new Router();

router.get("/", (ctx) => {
	ctx.response.type = "text/plain";
	ctx.response.body = "Hi";
});

router.get("/id/:id", (ctx) => {
	ctx.response.type = "text/plain";
	ctx.response.headers.set("x-powered-by", "benchmark");
	ctx.response.body = `${ctx.params.id} ${ctx.request.url.searchParams.get("name")}`;
});

router.post("/json", async (ctx) => {
	ctx.response.body = await ctx.request.body.json();
});

app.use(router.routes());
app.use(router.allowedMethods());

await app.listen({ port: 3000 });
