// The app on Bartok with a client that calls three of its routes: what
// `check-time.ts` gives the checker to see what the client's types cost.
import { createClient } from "@bartokjs/bartok/client";
import type { api } from "../../src/app.ts";

const client = createClient<typeof api>({ baseUrl: "http://localhost/api" });

export async function titleOf(slug: string) {
	const result = await client.get("/articles/{slug}", { params: { slug } });
	return result.status === 200 ? result.body.article.title : null;
}

export async function write(token: string, title: string) {
	const result = await client.post("/articles", {
		body: { article: { title, description: "About it", body: "All of it" } },
		headers: { authorization: `Token ${token}` },
	});
	return result.status === 201 ? result.body.article.slug : null;
}

export async function count(tag: string) {
	const result = await client.get("/articles", { query: { tag, limit: "5" } });
	return result.status === 200 ? result.body.articlesCount : 0;
}
