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

- **The worker's configuration** is in the plugin's `config` option here. Version 2 of the plugin also reads a `cloudflare.config.ts`. It doesn't read a `wrangler.jsonc`.
- **The build goes to `.cloudflare/output`**, regardless of `build.outDir`. `vite preview` runs the built worker from there, and `cf deploy --prebuilt` deploys it.
- **The client build's files are the worker's static assets.** Cloudflare serves a static asset before it invokes the worker, so the worker doesn't use `staticFiles()`. `headersFile: true` makes the files in `/_app/assets` immutable; see [Serving the client build's files](serving-the-client-builds-files.md).
- **Prerendering uses `vite preview`** as its command, as in the config above. [Prerendering pages](prerendering-pages.md) describes the options.
- **A worker that imports `node:async_hooks`**, for `AsyncLocalStorage`, needs the `nodejs_compat` compatibility flag: `compatibilityFlags: ["nodejs_compat"]` in the worker's configuration. Bartok Pages and its renderers don't import it.
- **Name the dependencies that Vite finds late.** Cloudflare's plugin pre-bundles the worker's dependencies before the worker starts. Vite finds most of them by scanning the app's source, and it finds the others when the worker first runs (`new dependencies optimized` in Vite's log). The worker is reloaded then. A reload while the worker is still starting can load a package twice, and Vite exits with `error when starting dev server`. Dependencies that are named in `environments.ssr.optimizeDeps.include` are pre-bundled at the start. With Preact's preset, name `preact/debug`, `preact/devtools`, and `preact/jsx-dev-runtime`.

[`examples/pages-cloudflare`](https://github.com/bartokjs/bartokjs/tree/latest/examples/pages-cloudflare) is an app with this setup.
