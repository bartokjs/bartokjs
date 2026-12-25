import { bartok, BartokResponse, json, parseText, text } from "bartokjs";
import { serveStatic } from "bartokjs/static";

// In the memory of one instance: what was written behind a response is
// there for the instance that wrote it alone.
const notes = new Map<string, string>();

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export const app = bartok()
	.get("/", () => text("Hello from Azure Functions"))
	.get("/request{+rest}", ({ request }) =>
		json({
			scheme: request.scheme,
			url: request.toURL()?.href ?? null,
			path: request.path,
			hasAddress: request.remoteAddress !== null,
			forged: request.remoteAddress === "192.0.2.1",
			adapter: request.adapter.name,
			signal: request.abortSignal !== undefined,
		}),
	)
	// The page's "Cookies": one, which stays a header, and several, which
	// Azure writes.
	.get("/cookies/{count}", ({ params }) => {
		const response = text("Cookies");
		const all = [
			"plain=a+b; Path=/; Secure; SameSite=None; Partitioned",
			"encoded=a%20b; Path=/; HttpOnly; Max-Age=60",
			"bare=1",
		];
		for (const cookie of all.slice(0, Number(params.count))) {
			response.headers.append("set-cookie", cookie);
		}
		return response;
	})
	// The page's "HTTP streams": a body that comes over time, and one that
	// is sent in chunks.
	.get(
		"/slow",
		() =>
			new BartokResponse(
				(async function* () {
					const encoder = new TextEncoder();
					for (const piece of ["one ", "two ", "three"]) {
						yield encoder.encode(piece);
						await sleep(500);
					}
				})(),
			),
	)
	.post("/echo", parseText(), (ctx) => text(ctx.body))
	// A body that fails after it began.
	.get(
		"/broken",
		() =>
			new BartokResponse(
				(async function* () {
					yield new TextEncoder().encode("the first piece");
					await sleep(100);
					throw new Error("thrown on purpose");
				})(),
			),
	)
	// Work that goes on behind the response.
	.post("/after/{id}", ({ request, params }) => {
		request.waitUntil(
			sleep(500).then(() => {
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
