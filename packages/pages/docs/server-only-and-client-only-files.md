# Server-only and client-only files

A file in the app's source with `.server.` in its name is server-only, and a file with `.client.` in its name is client-only:

```ts
// src/lib/projects.server.ts
import { db } from "./db.server.ts";

export function projectsOf(org: string) {
  return db.projects.where({ org });
}
```

- **The other side receives the file's export names, and nothing else.** Every export of `projects.server.ts` is `undefined` in the browser, whatever imports the file there. The file's code and its imports (the database, its password) aren't in any file that's built for the browser, and Vite's development server doesn't send them either. A `*.client.*` file is treated the same way for the server: None of it runs or is built there, so it can use `window` at its top level, and import things that only a browser can load.
- **Nothing checks that the names aren't used.** A component that calls `projectsOf()` in the browser calls `undefined`, and TypeScript doesn't report an error, because the file has the same types on both sides. This feature ensures that no server code reaches a browser because an import was left somewhere. Removing `serverLoad` from a page doesn't ensure that by itself: A module that isn't a page keeps everything that it has.
- **A mutation, a query, and a server form work as they do in any module**, in a `*.server.*` file too: The browser receives the code that sends the request for them. So a file can have a plain function, which a `serverLoad` calls, next to the query that the browser calls.
- **Only the app's own source is affected**: a script under `src` (the `source` option of `routes()`), and never a file in a package, where such a name may mean anything. A folder's name doesn't count either (`src/routes/client/` is a path of pages). Only the file's own name does.
- **Pages and layouts are excluded**: Their exports determine what's server-only in them.
- **`export * from` is rejected in such a file**: The other side receives the names, so they must be written out in the file.
- **Exceptions and other names** are options of `routes()`. Each side accepts glob patterns in Vite's format (relative to Vite's root, unless they begin with `**`):

```ts
routes({
  // A file that is for both sides, whatever its name says.
  serverOnly: { exclude: "src/lib/shared.server.ts" },
  // A folder as well as the names. `false` turns it off.
  clientOnly: { include: ["**/*.client.*", "src/widgets/**"] },
});
```
