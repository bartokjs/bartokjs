# Hot reloading on the server

With `node --watch` or nodemon, an edit restarts the process, and every connection and every in-memory value starts over. Vite's development server keeps the process and replaces modules instead (hot module replacement, HMR). After an edit, Vite runs the edited module again, and every module that imports it, up to the server entry. The modules that the edited module imports aren't run again, and they keep their state.

The page that's open in the browser follows the edit. When you edit a module that the server runs, such as a `serverLoad` function or a module that it imports, the page requests its data again and shows it. The document isn't reloaded, so the page's components keep their state.

A module that creates a resource at its top level, such as a database connection pool, an in-memory store, or a timer, creates a new one each time it runs again. The old one stays open.

**Create the resource in a separate module**, and import it where it's used. Editing a page or a route doesn't run that module again:

```ts
// src/stores.ts
import { memoryRateLimitStore } from "bartokjs/rate-limit";

export const limits = memoryRateLimitStore();
```

Bartok's in-memory stores (`memoryRateLimitStore()`, `memoryCacheStore()`, `memoryStorage()`) are such resources. The server entry runs again after every edit to a page, so a store that's created there is empty after every edit.

**Editing the resource's own module still runs it again.** To keep the resource across that edit, the module accepts its own updates, and it keeps the resource for its next run in `import.meta.hot.data`:

```ts
// src/db.ts
import { Pool } from "pg";

export const db: Pool = import.meta.hot?.data.db ?? new Pool();

if (import.meta.hot) {
  import.meta.hot.data.db = db;
  import.meta.hot.accept();
}
```

- **`import.meta.hot.accept()` makes Vite replace only this module.** The modules that import it don't run again. Write the call out in full: Vite finds it by its text, and doesn't detect `const hot = import.meta.hot; hot.accept()`.
- **A full reload runs every module again.** Vite does one when no module accepts an edit, and sometimes when a file is deleted. `import.meta.hot.data` survives a full reload, so `db` above does too.
- **`dispose` runs before a module is replaced, and a full reload doesn't call it.** So the module above stores the pool when it creates it, and not in `dispose`.
- **A resource that can't be passed on** is closed in `dispose`: `import.meta.hot.dispose(() => clearInterval(timer))`. For a full reload, close it in a listener as well: `import.meta.hot.on("vite:beforeFullReload", () => clearInterval(timer))`.
- **`import.meta.hot` is `undefined` in the built app**, so the build removes these blocks.
- **When the resource's configuration changes**, the module has to create the resource again. [vavite's readme](https://github.com/cyco130/vavite#cleaning-up-resources-on-hot-reload) shows how to compare the old configuration with the new one.

Each platform's plugin runs the server's modules in its own way:

- **With vavite**, the server entry accepts its own updates too: `if (import.meta.hot) import.meta.hot.accept();`.
- **With Cloudflare's Vite plugin**, the modules run in workerd, and `accept()`, `dispose()`, and `import.meta.hot.data` work the same way there.
- **With `vite-plugin-fastly`**, Fastly's local server runs every request in a new instance of the service, as Fastly Compute does. Module-level state only lasts for one request, so there's nothing to keep and nothing to close.
