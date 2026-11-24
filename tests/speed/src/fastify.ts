import fastify from "fastify";

const server = fastify({ logger: false })
	.get("/", () => "Hi")
	.get<{
		Params: { id: string };
		Querystring: { name?: string };
	}>("/id/:id", (req, res) => {
		res.header("x-powered-by", "benchmark");
		return `${req.params.id} ${req.query.name}`;
	})
	.post("/json", (req) => req.body);

server.listen({ port: 3000 }, function (err) {
	if (err) {
		server.log.error(err);
		process.exit(1);
	}
});
