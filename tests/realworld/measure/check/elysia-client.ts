// The app on Elysia with a client that calls three of its routes: what
// `check-time.ts` gives the checker to see what the client's types cost.
import { treaty } from "@elysia/eden";
import type { createConduitApp } from "../../elysia/app.ts";

const client = treaty<ReturnType<typeof createConduitApp>>("localhost");

export async function titleOf(slug: string) {
	const { data } = await client.api.articles({ slug }).get();
	return data ? data.article.title : null;
}

export async function write(token: string, title: string) {
	const { data } = await client.api.articles.post(
		{ article: { title, description: "About it", body: "All of it" } },
		{ headers: { authorization: `Token ${token}` } },
	);
	return data ? data.article.slug : null;
}

export async function count(tag: string) {
	const { data } = await client.api.articles.get({ query: { tag, limit: 5 } });
	return data ? data.articlesCount : 0;
}
