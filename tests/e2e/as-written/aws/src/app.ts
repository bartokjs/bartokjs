import { bartok, BartokResponse, json, text } from "bartokjs";
import { requestId } from "bartokjs/request-id";

// In the memory of one instance: what was written behind a response is
// there for the instance that wrote it alone.
const notes = new Map<string, string>();

const sleep = (ms: number) =>
	new Promise<void>((resolve) => setTimeout(resolve, ms));

export const app = bartok()
	// The example of the reference's page on a request's ID.
	.use(
		requestId({
			from: (ctx) => {
				const adapter = ctx.request.adapter;
				return adapter.name === "aws-lambda"
					? adapter.context.awsRequestId
					: undefined;
			},
		}),
	)
	.get("/", () => text("Hello from AWS Lambda"))
	.get("/id", (ctx) => text(ctx.requestId))
	.get("/request", ({ request }) =>
		json({
			scheme: request.scheme,
			url: request.toURL()?.href ?? null,
			hasAddress: request.remoteAddress !== null,
			forged: request.remoteAddress === "192.0.2.1",
			adapter: request.adapter.name,
		}),
	)
	// A body that comes over time: three pieces, a second in all.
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
				{ headers: { "content-type": "text/plain" } },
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
