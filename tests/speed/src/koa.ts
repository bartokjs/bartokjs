import Koa from "koa";
import Router from "@koa/router";
import { bodyParser } from "@koa/bodyparser";

const app = new Koa();
const router = new Router();

router.get("/", (ctx) => {
	ctx.type = "text/plain";
	ctx.body = "Hi";
});

router.get("/id/:id", (ctx) => {
	ctx.type = "text/plain";
	ctx.set("x-powered-by", "benchmark");
	ctx.body = `${ctx.params.id} ${ctx.query["name"]}`;
});

router.post("/json", (ctx) => {
	ctx.body = ctx.request.body;
});

app.use(bodyParser());
app.use(router.routes());
app.use(router.allowedMethods());

app.listen(3000);
