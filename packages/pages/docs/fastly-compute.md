# Fastly Compute

[vite-plugin-fastly](https://github.com/cyco130/vite-plugin-fastly) runs the app as a Compute service in Fastly's local server during development, and compiles it to a Wasm binary in a build. It replaces vavite in the Vite config:

```ts
// vite.config.ts
import { pages } from "@bartokjs/react/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { fastly } from "vite-plugin-fastly";

export default defineConfig({
  environments: {
    ssr: {
      build: { rolldownOptions: { input: "src/entry.fastly.ts" } },
      keepProcessEnv: false,
      optimizeDeps: { rolldownOptions: { output: { minify: true } } },
    },
  },
  plugins: [react(), fastly(), pages()],
});
```

```ts
// src/entry.fastly.ts
import { bartok } from "bartokjs";
import { csrf } from "bartokjs/csrf";
import { createFastlyHandler } from "bartokjs/fastly";
import { PublisherServer } from "@fastly/compute-js-static-publish";
import { command } from "vite-plugin-fastly:environment";
import rc from "../static-publish.rc.js";
import { pages } from "./routes.gen.ts";

const handler = createFastlyHandler(bartok().use(csrf()).use(pages));

export default handler;

if (command === "build") {
  const files = PublisherServer.fromStaticPublishRc(rc);

  addEventListener("fetch", (event) => {
    event.respondWith(
      files
        .serveRequest(event.request, { fallback: false, healthCheck: false })
        .then((file) => file ?? handler(event)),
    );
  });
}
```

- **The entry's default export returns the response.** In development, the plugin's module runner calls it for every request. `createFastlyHandler()` creates that function. `createFastlyListener()` creates a listener for Fastly's `fetch` event, which responds through the event.
- **A service has no file system**, so `staticFiles()` doesn't work there. [Fastly's static publisher](https://github.com/fastly/compute-js-static-publish) puts the client build's files into a KV Store (`compute-js-static-publish publish-content`, after `vite build`), and its `PublisherServer` serves them. The service must look for a file before it runs the app: A prerendered page is a file, and its page's route would respond otherwise. In the publisher's config, `autoExt: [".html"]` serves `pricing.html` at `/pricing`, and `staticItems: ["/_app/assets/"]` gives Vite's files a long `max-age`. `PublisherServer` sends a compressed file without `vary: accept-encoding`, so add that header to its responses, as the example does.
- **`fastly()` comes before `pages()` when the app prerenders.** The plugin then compiles the service before the build requests the pages. The prerender command publishes the files and starts the compiled service: `compute-js-static-publish publish-content --local && fastly compute serve --file dist/server/app.wasm --addr 127.0.0.1:4173`, with `url: "http://127.0.0.1:4173"`. Publish again after the build, so the KV Store has the prerendered pages.
- **Fastly's local server gives a request 128 MB of memory.** In development, React exceeds that limit unless `keepProcessEnv` is `false`, which loads one of React's two builds, and the pre-bundled dependencies are minified. Both settings are in the config above.
- **Every request runs in its own instance of the service.** Module-level state lasts for one request, so an in-memory store is empty for every request. Keep such state in one of Fastly's stores, like a KV Store. [Fastly Compute](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/docs/fastly-compute.md) describes this limit and the platform's other limits.
- **A service has no `AsyncLocalStorage`.** A module that imports `node:async_hooks` doesn't run there, which includes `@bartokjs/pages/async-context`. A query that's called on the server takes the request's context as an argument there: `search.run(ctx, input)`.

[`examples/pages-fastly`](https://github.com/bartokjs/bartokjs/tree/latest/examples/pages-fastly) is an app with this setup, with a prerendered page and the publisher's configuration.
