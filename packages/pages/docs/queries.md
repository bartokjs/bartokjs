# Queries

A query is a server function that reads something, and the browser calls it with a value. It's written, guarded, and called like a mutation, and it's rejected in the same way:

```ts
import { serverQuery } from "@bartokjs/pages";

const search = serverQuery(
  Search,
  (ctx: Levels["orgs/[org]/layout"]["ctx"], input) =>
    projects.search(ctx.params.org, input.text),
);

// In the browser:
const found = await search({ text });
```

The difference is how the request is sent:

- **With a GET, at a URL that's specific to the argument**: the URL that a mutation would have, then a key, and the value itself in the query string: `/_app/fn/<id>/<key>.json?_input=<the value>&_params=<the path parameters>`. So a cache can store a response, and a response can be a static file: A static file host ignores the query string, and serves the file at the path.
- **The key** is a hash of the path parameters and the value, as they're serialized. It's 14 lowercase letters and digits, however long the value is, so it's a valid file name anywhere. The server doesn't read it. Two values whose keys are in a different order (`{ a, b }` and `{ b, a }`) have different keys. They're only the same call when the same code created both, which is how a page calls a query.
- **Called with no argument**, a query has a single URL for each set of path parameters, without `_input`.
- **Called for a URL with a query string** (`search.at("/orgs/acme?invite=…")`), the query has that query string after its own, and so a separate URL for each query string: `…/<key>.json?_input=<the value>&_params=<the path parameters>&invite=…`. `_input` and `_params` are reserved for the call, and a URL that has one of them is rejected.
- **When the URL would be longer than 2000 characters, the call is posted** to the same path, with the value as the body. Such a call can't be cached, and it can't be a static file.
- **So a query must not change anything**: It may be requested again, by a cache or by anybody who has its URL, or not at all.
- **It can't be called on the server**, like a mutation. A `serverLoad` calls a plain function, and the query calls the same function. A `clientLoad` can call the query, and use the server's data when it's already available: `(c) => c.served ?? search({ text: "" })`.
- **Not available yet**: headers for the response (to specify how long a cache may keep it), a cache in the browser, which the app has to add (a query library can use these functions as they are, see [Using a query library](using-a-query-library.md)), and calls from the server, which need a way for the app to send a request to itself.
