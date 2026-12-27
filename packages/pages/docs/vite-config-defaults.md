# Vite config defaults

`pages()` sets eight parts of Vite's config, each only when the app's own config doesn't set it (a single-page app has fewer; see [Single-page apps](single-page-apps.md)):

- `appType` is `"custom"`: The app responds to every request, and Vite serves no `index.html`. Vite's `transformIndexHtml` hooks don't run for a page either, so a plugin that injects tags into an HTML file adds nothing to a page. A page's `head` export adds tags to its document.
- The client build's input is the browser entry, `src/entry.client.tsx`, or the file that the `clientEntry` option names.
- `build.assetsDir` is `_app/assets`, so the built scripts and style sheets are under `/_app`, next to the app's data and server function addresses. A file in `/_app/assets` has a hash of its content in its name, so it can be cached forever.
- The client build's `outDir` is `dist/client`, and the server build's `outDir` is `dist/server`. A `build.outDir` at the top of the app's config applies to both builds instead.
- The server build's `build.copyPublicDir` is `false`. The `public` folder's files are in the client build, and they aren't copied into the server build.
- The client build's `build.manifest` is `true`. The server reads each page's scripts and style sheets from Vite's manifest of the client build. `vite build` copies the manifest into the server build and then deletes `.vite/manifest.json` from the client build, because a host that serves every file in `dist/client` would serve the manifest too, and the manifest lists the path of every module in the app's source. If the app's config sets `build.manifest` for the client build, the manifest stays in the client build.
- `builder` is set in a build, as `vite build --app` sets it. So `vite build` builds the client and then the server, and `vite build --ssr` builds the server alone.

`pages()` also defines two values for the app's code, in every environment. They have the names and the values that vavite defines, so an app can have both plugins:

- `import.meta.env.COMMAND` is `"serve"` in Vite's development server and `"build"` in the built app. A server entry uses it to listen only when it's built: `if (import.meta.env.COMMAND === "build") serve(handler);`.
- `import.meta.env.ENVIRONMENT` is the name of the module's Vite environment: `"client"`, `"ssr"`, or the name that a platform's plugin gives its environment.

The renderer package exports `pages()`. It combines three plugins from `@bartokjs/pages/vite`: one that registers the renderer, `fsRoutes()`, and `routes()`. It accepts the options of `routes()`, the `mode` option of `fsRoutes()`, and the renderer's options. `fsRoutes: false` turns file-system routing off, for an app whose pages all come from another plugin.
