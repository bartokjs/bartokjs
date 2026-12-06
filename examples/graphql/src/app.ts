import { bartok, json, mount, type BaseContext } from "@bartokjs/bartok";
import { createYoga } from "graphql-yoga";
import { schema, type GraphQLContext, type Note } from "./schema.ts";

// GraphQL Yoga's server is a function that takes a `Request` and answers
// with a `Response`, which is what `mount()` takes. Yoga is told where it
// is served, so that the links of its GraphiQL page are right, and the
// mount leaves the path as it is.
const yoga = createYoga<GraphQLContext>({
	schema,
	graphqlEndpoint: "/graphql",
});

const notes: Note[] = [{ id: "1", text: "The first note", author: "ada" }];

export const app = bartok()
	.get("/health", () => json({ ok: true }))
	// What the hooks of the app make is the context of a resolver: the mount
	// gives the context of the route to Yoga as its second argument. Only
	// `request` is not the app's there: Yoga has its own `Request` under
	// that name.
	.derive("user", ({ request }) => request.headers.get("x-user"))
	.decorate("notes", notes)
	.use(
		"/graphql",
		mount<BaseContext & GraphQLContext>(yoga.fetch, { stripPrefix: false }),
	);
