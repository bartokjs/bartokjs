# Cloudflare Workers

[Cloudflare's Vite plugin](https://developers.cloudflare.com/workers/vite-plugin/) runs the app as a worker in workerd, in development and in `vite preview`. It replaces vavite in the Vite config, and the server entry is a worker:

```ts
// vite.config.ts
import { pages } from "@bartokjs/react/vite";
import { cloudflare } from "@cloudflare/vite-plugin";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [
    react(),
    pages({
      prerender: {
        paths: ["/"],
        command: "vite preview --port 4173 --strictPort",
        url: "http://localhost:4173",
      },
      headersFile: true,
    }),
    cloudflare({
      config: (loaded) => ({
        ...loaded,
        worker: {
          ...loaded.worker,
          name: "my-app",
          entrypoint: "src/entry.worker.ts",
          compatibilityDate: "2026-12-01",
        },
      }),
    }),
  ],
});
```

```ts
// src/entry.worker.ts
import { bartok } from "bartokjs";
import { createCloudflareHandler } from "bartokjs/cloudflare";
import { csrf } from "bartokjs/csrf";
import { pages } from "./routes.gen.ts";

export default {
  fetch: createCloudflareHandler(bartok().use(csrf()).use(pages)),
};
```

- **The worker's configuration** is in the plugin's `config` option here. Version 2 of the plugin also reads a `cloudflare.config.ts`, which is where an app with bindings keeps its configuration; see [Bindings](#bindings). It doesn't read a `wrangler.jsonc`.
- **The build goes to `.cloudflare/output`**, regardless of `build.outDir`. `vite preview` runs the built worker from there, and `cf deploy --prebuilt` deploys it.
- **The client build's files are the worker's static assets.** Cloudflare serves a static asset before it invokes the worker, so the worker doesn't use `staticFiles()`. `headersFile: true` makes the files in `/_app/assets` immutable; see [Serving the client build's files](serving-the-client-builds-files.md).
- **Prerendering uses `vite preview`** as its command, as in the config above. [Prerendering pages](prerendering-pages.md) describes the options.
- **A worker that imports `node:async_hooks`**, for `AsyncLocalStorage`, needs the `nodejs_compat` compatibility flag: `compatibilityFlags: ["nodejs_compat"]` in the worker's configuration. In Bartok Pages, only the entry `@bartokjs/pages/async-context` imports it, for an app that calls `asyncContext()`. See [Calling a query on the server without a context](queries.md#calling-a-query-on-the-server-without-a-context).
- **Name the dependencies that Vite finds late.** Cloudflare's plugin pre-bundles the worker's dependencies before the worker starts. Vite finds most of them by scanning the app's source, and it finds the others when the worker first runs (`new dependencies optimized` in Vite's log). The worker is reloaded then. A reload while the worker is still starting can load a package twice, and Vite exits with `error when starting dev server`. Dependencies that are named in `environments.ssr.optimizeDeps.include` are pre-bundled at the start. With Preact's preset, name `preact/debug`, `preact/devtools`, and `preact/jsx-dev-runtime`.
- **A dependency that's imported for the first time while the development server runs** is pre-bundled then, and the worker is reloaded. This happens whenever a module gets a new import, such as `bartokjs/cookie`. Several reloads in quick succession can leave the worker with two copies of a package, and its next reload fails. With two copies of Bartok, the error is `two copies of bartokjs are loaded`. Restart the development server.

## Bindings

`bindings<Env>()` from `bartokjs/cloudflare` makes the worker's bindings (a D1 database, a KV namespace, a secret) available on `ctx.env`. Add it to the chain that the app uses before `pages`, and pass that chain's module to `pages()` as its `context`:

```ts
// src/shared.ts
import { chain, type BaseContext } from "bartokjs";
import { bindings } from "bartokjs/cloudflare";

export const shared = chain<BaseContext>().use(bindings<Env>());

// src/entry.worker.ts
export default {
  fetch: createCloudflareHandler(bartok().use(csrf()).use(shared).use(pages)),
};

// vite.config.ts
pages({ context: { module: "src/shared.ts", export: "shared" } });
```

- **Every level's `ctx` has `env`**, in a hook, a before-load function, a load function, and a server function: `ctx.env.DB` in a `serverLoad`. See [The app's context in the pages' types](app-context.md) for what `context` does.
- **Declare the bindings in a `cloudflare.config.ts`**, and move the worker's configuration there from the plugin's `config` option. Cloudflare's `cf` CLI reads that file. See [Bindings](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/docs/cloudflare-workers.md#bindings) in Bartok's page on Cloudflare Workers for the file, and for the `Env` type that `cf workers types` generates.
- **The example's `tsconfig.json` excludes the `.cloudflare` folder.** If the generated types are in that folder, add their folder to `include`. The folder isn't committed, so generate the types after an install, before the type check.
- **A module without a request**, such as one that creates a database client, can't read `ctx.env`. Cloudflare's own module has the bindings there: `import { env } from "cloudflare:workers"`. See [Bindings](https://developers.cloudflare.com/workers/runtime-apis/bindings/) in Cloudflare's documentation.
- **Secrets in development** are in a `.dev.vars` file, which the example's `.gitignore` lists. See [Secrets](https://developers.cloudflare.com/workers/configuration/secrets/) in Cloudflare's documentation.

[`examples/pages-cloudflare`](https://github.com/bartokjs/bartokjs/tree/latest/examples/pages-cloudflare) is an app with this setup, without bindings.
