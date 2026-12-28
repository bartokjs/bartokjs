# A starter for an API

The smallest Bartok app to start a project from: an app with two routes, a server, and a test. Its only dependency is Bartok.

```sh
pnpm install
pnpm dev
```

`pnpm dev` runs the server on Node, and restarts it when a file changes. It listens on port 3000, or on the `PORT` of the environment:

```sh
curl localhost:3000/hello/ada
```

`pnpm start` runs it on Node without restarting. The same files run on Bun with `pnpm start:bun` and on Deno with `pnpm start:deno`: `serve()` from `bartokjs/serve` uses the server of the runtime that it runs on.

- `src/app.ts` is the app. It's in a module of its own, without the server, so that a test can import it. The entry file of another platform imports it too: See [Deploying](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/docs/deploying.md) for a page on each platform.
- `src/server.ts` starts the server.
- `src/app.test.ts` sends the app requests without a port, with `createFetchHandler`. It uses Node's own test runner. [Testing](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/docs/guide/testing.md) shows how to test with the typed client.

`pnpm test` type-checks the project and runs the tests.

[Getting started](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/docs/guide/getting-started.md) is the first chapter of the guide, and `AGENTS.md` points a coding agent at the docs in `node_modules`.
