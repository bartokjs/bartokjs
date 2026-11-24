import polka from "polka";
import { json } from "milliparsec";

polka()
	.use(json())
	.get("/", (_req, res) => {
		res.setHeader("content-type", "text/plain;charset=UTF-8");
		res.end("Hi");
	})
	.get("/id/:id", (req, res) => {
		res.setHeader("content-type", "text/plain;charset=UTF-8");
		res.setHeader("x-powered-by", "benchmark");
		res.end(`${req.params.id} ${req.query.name}`);
	})
	.post("/json", (req, res) => {
		res.setHeader("content-type", "application/json");
		res.end(JSON.stringify((req as unknown as { body: unknown }).body));
	})
	.listen(3000);
