import { bartok, json, text } from "bartokjs";

// In the memory of one instance: what was written behind a response is
// there for the instance that wrote it alone.
const notes = new Map<string, string>();

export const app = bartok()
	.get("/", () => text("Hello from a function of Netlify"))
	.get("/request", ({ request }) =>
		json({
			scheme: request.scheme,
			url: request.toURL()?.href ?? null,
			hasAddress: request.remoteAddress !== null,
			forged: request.remoteAddress === "192.0.2.1",
			adapter: request.adapter.name,
		}),
	)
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
