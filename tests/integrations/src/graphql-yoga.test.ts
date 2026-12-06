// GraphQL Yoga, whose server is a handler of the Fetch API, mounted in an
// app: queries and mutations, what a hook made as the context of a
// resolver, its GraphiQL page, and a subscription as server-sent events.
import { describe, expect, test } from "vitest";
import { bartok, mount, text, type BaseContext } from "@bartokjs/bartok";
import { createSchema, createYoga } from "graphql-yoga";
import { listen } from "./helpers.ts";

interface Note {
	id: string;
	text: string;
}

function yogaOf(graphqlEndpoint: string) {
	const notes: Note[] = [{ id: "1", text: "the first" }];

	// What the app gives a request is in the context of a resolver, but for
	// `request`: Yoga has one of its own there, the `Request` that the mount
	// made, and that one wins. So the type names what is used, and not the
	// whole context of the route.
	return createYoga<{ user: string | null }>({
		graphqlEndpoint,
		logging: false,
		maskedErrors: true,
		schema: createSchema({
			typeDefs: /* GraphQL */ `
				type Note {
					id: ID!
					text: String!
				}
				type Query {
					notes: [Note!]!
					me: String
					path: String!
					broken: String
				}
				type Mutation {
					addNote(text: String!): Note!
				}
				type Subscription {
					countdown(from: Int!): Int!
				}
			`,
			resolvers: {
				Query: {
					notes: () => notes,
					me: (_, __, ctx) => ctx.user,
					path: (_, __, ctx) => new URL(ctx.request.url).pathname,
					broken: () => {
						throw new Error("a secret of the server");
					},
				},
				Mutation: {
					addNote: (_, { text }: { text: string }) => {
						const note = { id: String(notes.length + 1), text };
						notes.push(note);
						return note;
					},
				},
				Subscription: {
					countdown: {
						async *subscribe(_, { from }: { from: number }) {
							for (let i = from; i >= 0; i--) {
								await new Promise((resolve) => setTimeout(resolve, 5));
								yield { countdown: i };
							}
						},
					},
				},
			},
		}),
	});
}

const appOf = (path: string, graphqlEndpoint: string, stripPrefix: boolean) =>
	bartok()
		.get("/health", () => text("ok"))
		.derive("user", ({ request }) => request.headers.get("x-user"))
		// The context that the handler is given is said, and checked against
		// what the app has made by here: without the `derive` above this does
		// not compile.
		.use(
			path,
			mount<BaseContext & { user: string | null }>(
				yogaOf(graphqlEndpoint).fetch,
				{ stripPrefix },
			),
		);

describe.each([
	{
		name: "where it is told that it is",
		path: "/graphql",
		endpoint: "/graphql",
		stripPrefix: false,
	},
	{
		name: "with the prefix stripped",
		path: "/api/graphql",
		endpoint: "/",
		stripPrefix: true,
	},
])("GraphQL Yoga, mounted $name", async ({ path, endpoint, stripPrefix }) => {
	const { origin } = await listen(() => appOf(path, endpoint, stripPrefix));
	const url = origin + path;

	// The path that Yoga sees.
	const seen = stripPrefix ? "/" : path;

	const ask = async (query: string, headers: Record<string, string> = {}) => {
		const response = await fetch(url, {
			method: "POST",
			headers: { "content-type": "application/json", ...headers },
			body: JSON.stringify({ query }),
		});
		return [response.status, await response.json()] as const;
	};

	test("answers a query, by POST and by GET", async () => {
		expect(await ask("{ notes { id text } }")).toEqual([
			200,
			{ data: { notes: [{ id: "1", text: "the first" }] } },
		]);

		const got = await fetch(
			`${url}?query=${encodeURIComponent("{ notes { id } }")}`,
		);
		expect(got.status).toBe(200);
		expect(await got.json()).toEqual({ data: { notes: [{ id: "1" }] } });
	});

	test("runs a mutation", async () => {
		expect(
			await ask('mutation { addNote(text: "the second") { id text } }'),
		).toEqual([200, { data: { addNote: { id: "2", text: "the second" } } }]);
		expect(await ask("{ notes { id } }")).toEqual([
			200,
			{ data: { notes: [{ id: "1" }, { id: "2" }] } },
		]);
	});

	test("a resolver has what the hooks of the app made, and the request", async () => {
		expect(await ask("{ me path }", { "x-user": "ada" })).toEqual([
			200,
			{ data: { me: "ada", path: seen } },
		]);
		expect(await ask("{ me }")).toEqual([200, { data: { me: null } }]);
	});

	test("its errors are its own: a query that is wrong, and a resolver that throws", async () => {
		// The status is Yoga's too: a 400 for a client that asks for the
		// media type of GraphQL over HTTP, and a 200 for one that asks for JSON.
		const [status, wrong] = await ask("{ nothing }", {
			accept: "application/graphql-response+json",
		});
		expect(status).toBe(400);
		expect((await ask("{ nothing }", { accept: "application/json" }))[0]).toBe(
			200,
		);
		expect(wrong).toMatchObject({
			errors: [{ message: expect.stringContaining("nothing") as string }],
		});

		const [, broken] = await ask("{ broken }");
		expect(broken).toMatchObject({ data: { broken: null } });
		expect(JSON.stringify(broken)).not.toContain("a secret of the server");
	});

	test("gives its GraphiQL page to a browser", async () => {
		const response = await fetch(url, { headers: { accept: "text/html" } });

		expect(response.status).toBe(200);
		expect(response.headers.get("content-type")).toContain("text/html");
		expect(await response.text()).toContain("GraphiQL");
	});

	test("sends a subscription as events, one by one", async () => {
		const response = await fetch(url, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				accept: "text/event-stream",
			},
			body: JSON.stringify({ query: "subscription { countdown(from: 3) }" }),
		});

		expect(response.status).toBe(200);
		expect(response.headers.get("content-type")).toContain("text/event-stream");

		const chunks: string[] = [];
		const decoder = new TextDecoder();
		for await (const chunk of response.body!) {
			chunks.push(decoder.decode(chunk, { stream: true }));
		}
		const events = chunks.join("");
		expect(
			Array.from(events.matchAll(/"countdown":(\d)/g), (match) => match[1]),
		).toEqual(["3", "2", "1", "0"]);
		expect(events).toContain("event: complete");
		// They came as they were made, and not all at the end.
		expect(chunks.length).toBeGreaterThan(2);
	});

	test("the routes of the app beside it are the app's", async () => {
		expect(await (await fetch(`${origin}/health`)).text()).toBe("ok");
		expect((await fetch(`${origin}/nothing`)).status).toBe(404);
	});
});
