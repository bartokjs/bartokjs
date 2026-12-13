/* eslint-disable no-console */
// The server of the runtime that runs this, with no framework and no app,
// for cold-start.ts: what a process costs before anything of an app.
// What is used of Bun and of Deno, which are there when this runs on them.
declare const Bun: {
	serve(options: { port: number; fetch(request: Request): Response }): unknown;
};
declare const Deno: {
	serve(
		options: { port: number; onListen(): void },
		fetch: (request: Request) => Response,
	): unknown;
};

const port = Number(process.env.PORT ?? 3000);
const notFound = () => new Response(null, { status: 404 });

if ("deno" in process.versions) {
	Deno.serve({ port, onListen: () => console.log("ready") }, notFound);
} else if ("bun" in process.versions) {
	Bun.serve({ port, fetch: notFound });
	console.log("ready");
} else {
	// Imported here, so that Bun and Deno do not load what they do not use.
	const { createServer } = await import("node:http");
	createServer((request, response) => {
		request.resume();
		response.statusCode = 404;
		response.end();
	}).listen(port, () => {
		console.log("ready");
	});
}
