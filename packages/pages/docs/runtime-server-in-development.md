# The runtime's own server in development

With `vavite()` and no options, the server entry exports a listener, and Vite's development server calls it for every request. That server is Node's `http` server, also when Bun or Deno runs Vite. To develop with Bun's server, Deno's server, or uWebSockets.js, the entry starts its server itself, and vavite's entry type `runnable-server` makes Vite's server proxy to it:

```ts
// vite.config.ts
vavite({
  entries: [
    {
      entry: "/src/entry.server.ts",
      type: "runnable-server",
      proxyOptions: { target: "http://localhost:3000" },
    },
  ],
});
```

```ts
// src/entry.server.ts
import { bartok } from "bartokjs";
import { serve } from "bartokjs/bun";
import { csrf } from "bartokjs/csrf";
import { pages } from "./routes.gen.ts";

const last = import.meta.hot?.data.server as
  | ReturnType<typeof serve>
  | undefined;
await last?.close({ force: true });

const server = serve(bartok().use(csrf()).use(pages).createHandler());

if (import.meta.hot) {
  import.meta.hot.data.server = server;
  import.meta.hot.accept();
}
```

- **The runtime runs Vite**: `bun --bun vite`, or `deno run -A npm:vite`. For uWebSockets.js, Node runs Vite, and `serve()` comes from `@bartokjs/uwebsockets`.
- **The entry closes the server that its last run started.** After an edit, Vite runs the entry again in the same process, and the old server still has the port. The entry keeps its server in `import.meta.hot.data` and doesn't close it in `dispose`, because a full reload doesn't call `dispose`; see [Hot reloading on the server](hot-reloading-on-the-server.md).
- **`bartokjs/serve` needs a setting in development.** That entry selects the runtime's `serve()` by the package's export conditions, and Vite resolves the server's dependencies with Node's conditions. Name the runtime's condition in `ssr.resolve.externalConditions`: `["bun", "node"]`, or `["deno", "node"]`. An import of `bartokjs/bun` or `bartokjs/deno` needs no setting.

[`examples/pages-custom-server`](https://github.com/bartokjs/bartokjs/tree/latest/examples/pages-custom-server) is an app with this setup, on Bun.
