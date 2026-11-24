import express from "express";

const app = express();
app.disable("x-powered-by");
app.disable("etag");

app
	.use(express.json())
	.get("/", (_req, res) => {
		res.setHeader("content-type", "text/plain").send("Hi");
	})
	.post("/json", ({ body }, res) => {
		res.json(body);
	})
	.get("/id/:id", ({ params: { id }, query: { name } }, res) => {
		res
			.setHeader("x-powered-by", "benchmark")
			.setHeader("content-type", "text/plain")
			.send(`${id} ${name}`);
	})
	.listen(3000);
