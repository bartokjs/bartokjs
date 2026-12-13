// The app on Hono with a client that calls three of its routes: what
// `check-time.ts` gives the checker to see what the client's types cost.
import { hc } from "hono/client";
import type { createConduitApp } from "../../hono/app.ts";

const client = hc<ReturnType<typeof createConduitApp>>("http://localhost");

export async function titleOf(slug: string) {
	const response = await client.api.articles[":slug"].$get({
		param: { slug },
	});
	return response.status === 200 ? (await response.json()).article.title : null;
}

export async function write(token: string, title: string) {
	const response = await client.api.articles.$post(
		{
			json: { article: { title, description: "About it", body: "All of it" } },
		},
		{ headers: { authorization: `Token ${token}` } },
	);
	return response.status === 201 ? (await response.json()).article.slug : null;
}

export async function count(tag: string) {
	const response = await client.api.articles.$get({
		query: { tag, limit: "5" },
	});
	return response.status === 200 ? (await response.json()).articlesCount : 0;
}
