# Integrations

Bartok with the libraries that it is meant to be used with. Each has a test file that mounts it in an app as a handler of the Fetch API (`mount()`), starts a server with `serve()`, and talks to it over HTTP:

- [Better Auth](https://better-auth.com): signing up, in and out through the mount, and a route of the app that reads the session in a hook. With the `basePath` that it has by itself, with one of its own choosing, and at the root under a prefix that the mount strips.
- [Hono](https://hono.dev): an app mounted whole, with the context of the route as its bindings, and one whose routes are said one by one, with the typed client.
- [GraphQL Yoga](https://the-guild.dev/graphql/yoga-server): queries and mutations by POST and by GET, what a hook of the app made as the context of a resolver, the page of GraphiQL, and a subscription as server-sent events. Where it is told that it is, and at the root under a prefix that the mount strips.
- A request that is not Node's own (`toRequest`, with the one of [srvx](https://srvx.h3.dev)): a Hono app and Better Auth mounted with it.

And the other way round, an app as a function of the Fetch API (`createFetchHandler`): as a route of a Hono app, behind the typed client without a server, and mounted in another app. And as a middleware of [Express](https://expressjs.com) and of [Connect](https://github.com/senchalabs/connect) (`createNodeMiddleware`), which answer what no route of the app takes: on Node only.

```sh
pnpm build                                      # the tests import the built package
pnpm --filter @bartokjs/tests-integrations test
pnpm --filter @bartokjs/tests-integrations on-bun
```

`on-bun` runs Vitest itself on Bun, so that the server is Bun's. The helper refuses to go on when the server is not the one of the runtime that the tests run on.
