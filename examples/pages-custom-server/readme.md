# Bartok Pages with a custom server

A small app with pages, rendered with React, that starts its own server in development too. The server is Bun's, through `serve()` from `bartokjs/bun`. [vavite](https://github.com/cyco130/vavite) runs the server entry, and Vite's development server proxies requests to the app's server. The app is a link shortener that only lists its links, so there's nothing to set up.

Use this setup when the app needs its runtime's server in development: Bun's or Deno's, or uWebSockets.js. In [`pages-node`](../pages-node), the app runs inside Vite's development server instead, which is Node's `http` server.

```sh
bun install
bun dev
```

`bun dev` starts Vite's development server on port 5173 and the app's server on port 3000. Open the first: It serves the browser's modules and passes every other request on to the app.

| Page            | What it shows                                                                                    |
| --------------- | ------------------------------------------------------------------------------------------------ |
| `/`             | A prerendered page. The build renders it once, and the server sends it as a file.                |
| `/links`        | A page that the server renders for every request, with a filter that runs in the browser.        |
| `/links/{slug}` | A page with a parameter. For a slug that doesn't exist, it's a 404 with the page's own boundary. |
| Any other path  | A 404 from the catch-all page.                                                                   |

- `vite.config.ts` has three plugins: React's, `pages()` from `@bartokjs/react/vite`, and vavite. vavite's entry has the type `runnable-server`, and `proxyOptions.target` is the address of the app's server.
- `src/entry.server.ts` is the server entry. It's a Bartok app that uses the pages, and it calls `serve()`. The built server also serves the client build's files, with `staticFiles()`.
- `src/entry.client.tsx` is the browser entry. It hydrates the page that the server rendered.
- `src/routes` has the pages and the root layout. `pages()` generates `src/routes.gen.ts` and `src/routes.client.gen.ts` from them. Both are committed.
- `src/links.ts` has the links, which stand in for a database.
- `public/robots.txt` is a file that's served as it is.

## An edit restarts the app's server

After an edit, Vite runs the server entry again, in the same process. The entry then starts a new server, and the old server still has the port. So the entry closes the old server first:

```ts
const last = import.meta.hot?.data.server as
  | ReturnType<typeof serve>
  | undefined;
await last?.close({ force: true });

const server = serve(handler);

if (import.meta.hot) {
  import.meta.hot.data.server = server;
  import.meta.hot.accept();
}
```

- **The entry stores its server in `import.meta.hot.data`**, which Vite keeps for the module's next run.
- **The entry doesn't close its server in `import.meta.hot.dispose()`.** Vite sometimes runs every module again without calling `dispose`, for example after a page's file is deleted.
- **Write `import.meta.hot.accept()` out in full.** Vite finds the call by its text. With `const hot = import.meta.hot; hot.accept()`, Vite runs every module again after every edit.

## Build and start

```sh
bun run build
bun start
```

`bun run build` builds the server into `dist/server` and the browser's files into `dist/client`. Then it prerenders the home page: It starts the built server on a free port with the `command` in `vite.config.ts`, requests `/` and the page's data, and writes both into `dist/client`. Add a path to `prerender` in `vite.config.ts` to prerender another page.

`bun start` runs the built server on port 3000, or on the `PORT` of the environment. It sets `NODE_ENV` to `production`, which selects React's production build.

`staticFiles()` sends each kind of file with its own `cache-control`: The files in `/_app/assets` are immutable, the prerendered home page is revalidated on every request, and `robots.txt` is cached for an hour.

## On Deno, or with uWebSockets.js

The setup is the same with another server. Three things change:

- **The import of `serve()`**: `bartokjs/deno` for Deno, and `@bartokjs/uwebsockets` for uWebSockets.js, which runs on Node.
- **The commands in `package.json`**: `deno run -A npm:vite` and `deno run -A dist/server/entry.server.js` for Deno, and `vite` and `node dist/server/entry.server.js` for uWebSockets.js.
- **The `command` of `prerender`** in `vite.config.ts`, which starts the built server.

[Bartok Pages' documentation](https://github.com/bartokjs/bartokjs/blob/main/packages/pages/docs/README.md) covers pages, layouts, and the plugin's options, and [The server](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/docs/server.md) explains the options of `serve()`.

`bun run test` type-checks the app.
