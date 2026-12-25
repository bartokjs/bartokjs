import { bartok, json, parseJson, text } from "bartokjs";
import { serveStatic } from "bartokjs/static";

// In the memory of one instance: what was written behind a response is
// there for the instance that wrote it alone.
const notes = new Map<string, string>();

export const app = bartok()
	.get("/", () => text("Hello from Cloud Run"))
	.get("/request", ({ request }) =>
		json({
			scheme: request.scheme,
			url: request.toURL()?.href ?? null,
			hasAddress: request.remoteAddress !== null,
			forged: request.remoteAddress === "192.0.2.1",
			adapter: request.adapter.name,
		}),
	)
	// A body that the framework has read before the app is called.
	.post("/echo", parseJson({ maxSize: 64 }), (ctx) => json({ got: ctx.body }))
	// Work that goes on behind the response.
	.post("/after/{id}", ({ request, params }) => {
		request.waitUntil(
			new Promise((resolve) => setTimeout(resolve, 500)).then(() => {
				notes.set(params.id, "written behind the response");
			}),
		);
		return text("Answered");
	})
	.get("/notes/{id}", ({ params }) =>
		json({ note: notes.get(params.id) ?? null }),
	);

// The page's "Files": the folder is deployed with the function.
export const appWithFiles = bartok()
	.use(app)
	.use(serveStatic(new URL("../public", import.meta.url)));
