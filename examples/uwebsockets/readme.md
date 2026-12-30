# Bartok on uWebSockets.js

A small API that runs on [uWebSockets.js](https://github.com/uNetworking/uWebSockets.js), an HTTP server for Node that's written in C++: a link shortener that only reads its links, so there's nothing to set up.

```sh
pnpm install
pnpm start
```

It listens on port 3000, or on the `PORT` of the environment. `pnpm dev` starts it too, and restarts it when a file changes.

```sh
curl localhost:3000/
curl localhost:3000/links
curl -i localhost:3000/docs
```

| Route         | What it does                                                       |
| ------------- | ------------------------------------------------------------------ |
| `GET /`       | Returns a line of text with the name of the adapter.               |
| `GET /links`  | Lists the links as JSON.                                           |
| `GET /{slug}` | Redirects to the link's URL, or returns a 404 for an unknown slug. |

- `src/app.ts` is the app, and `src/links.ts` has its links.
- `src/server.ts` starts the server. Its `serve()` comes from `@bartokjs/uwebsockets`, and it takes the same options as the `serve()` of `bartokjs/serve`.

uWebSockets.js isn't on npm, so `package.json` installs it from GitHub, with the tag of a version. That version must have a binary for the Node version that runs it. See [the readme of `@bartokjs/uwebsockets`](https://github.com/bartokjs/bartokjs/tree/main/packages/uwebsockets) for the differences from Bartok's own server, and for WebSockets.

`pnpm test` type-checks the app.
