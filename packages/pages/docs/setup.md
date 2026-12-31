# Setup

The quickest start is a copy of an example:

```sh
npx giget@latest gh:bartokjs/bartokjs/examples/pages-node#latest my-app
```

To set an app up by hand, install Bartok Pages, a renderer, the UI library, and Vite with its plugins:

```sh
npm install bartokjs @bartokjs/pages @bartokjs/react react react-dom
npm install -D vite @vitejs/plugin-react vavite
```

The Vite config has three plugins: the UI library's Vite plugin, the renderer's `pages()`, and a plugin that runs the server entry. [vavite](https://github.com/cyco130/vavite) runs the server entry on Node, Bun, and Deno. It runs the app inside Vite's development server, or it proxies to a server that the app starts itself; see [The runtime's own server in development](runtime-server-in-development.md). On Cloudflare Workers and Fastly Compute, the platform's Vite plugin replaces vavite; see [Cloudflare Workers](cloudflare-workers.md) and [Fastly Compute](fastly-compute.md).

```ts
// vite.config.ts
import { pages } from "@bartokjs/react/vite";
import react from "@vitejs/plugin-react";
import { vavite } from "vavite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), pages(), vavite()],
});
```

The pages are at the root of the app's origin: `src/routes/(home).page.tsx` is at `/`. An app with pages can't be served under a prefix like `/app` yet. Vite's `base` option only changes the URLs of the files that Vite builds.

The server entry adds the pages to a Bartok app:

```ts
// src/entry.server.ts
import { bartok } from "bartokjs";
import { csrf } from "bartokjs/csrf";
import { createNodeListener, serve } from "bartokjs/node";
import { staticFiles } from "@bartokjs/pages/static";
import { pages } from "./routes.gen.ts";

const built = import.meta.env.COMMAND === "build";

// The built server serves the client build's files. In development, Vite's
// server does that.
const handler = built
  ? bartok()
      .use(csrf())
      .use(staticFiles(new URL("../client", import.meta.url)))
      .use(pages)
      .createHandler()
  : bartok().use(csrf()).use(pages).createHandler();

// vavite calls this listener in Vite's development server.
export default createNodeListener(handler);

// The built server listens on `PORT`, or on 3000.
if (built) serve(handler);

if (import.meta.hot) import.meta.hot.accept();
```

`csrf()` rejects a request that another site made the visitor's browser send. An app with pages must use it before the pages: Without it, a form on another site can be submitted to one of the app's [server forms](server-forms.md). See [CSRF](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/docs/reference/csrf.md) for what it checks.

The browser entry starts the pages in the browser:

```tsx
// src/entry.client.tsx
import { start } from "@bartokjs/pages/client";
import {
  find,
  hooks,
  renderer,
  routes,
  services,
} from "./routes.client.gen.ts";

void start({ routes, find, renderer, hooks, services });
```

`hooks` contains the plugins' hooks for the browser, and `services` the factories of the browser's [services](services.md). Each is an empty array in an app without any. See [Writing a plugin](writing-a-plugin.md) for what a plugin can add.

`start()` returns a promise of the app's navigation. See [Navigating outside a component](navigating-outside-a-component.md) for what it's used for.

With file-system routing, a page is a file in `src/routes`:

```tsx
// src/routes/(home).page.tsx
import type { Levels } from "../routes.gen.ts";

export function serverLoad() {
  return { renderedAt: new Date().toISOString() };
}

export default function HomePage(props: Levels["(home).page"]["props"]) {
  return <h1>Rendered at {props.renderedAt}</h1>;
}
```

`vite` starts the development server. `vite build` builds the client and the server, and `node dist/server/entry.server.js` starts the built server.

`pages()` generates two files from the app's pages: `src/routes.gen.ts`, which the server entry imports, and `src/routes.client.gen.ts`, which the browser entry imports. Vite writes them when it starts and when the pages change, so run `vite` or `vite build` once before the first type check. Commit both files, so that the type checker can read them in a fresh checkout. Exclude `*.gen.ts` from the app's formatter, because a formatter would format them differently: Add the pattern to `.prettierignore` for Prettier, or to `ignorePatterns` in `.oxfmtrc.json` for Oxfmt. Prettier only reads the `.prettierignore` file in the folder that it runs in. In a monorepo, put the file in the app's folder when a script or lint-staged runs Prettier from there. Oxfmt also reads a parent folder's `.oxfmtrc.json`.

The app's `tsconfig.json` needs these options:

```json
{
  "compilerOptions": {
    "noEmit": true,
    "allowImportingTsExtensions": true,
    "types": ["vite/client", "@bartokjs/pages/env"],
    "jsx": "react-jsx"
  }
}
```

- `allowImportingTsExtensions` allows an import path that ends with `.ts` or `.tsx`. The generated files import the pages that way, and so does an import of `./routes.gen.ts`. TypeScript only accepts the option together with `noEmit` or `emitDeclarationOnly`.
- `"@bartokjs/pages/env"` declares the types of the `?assets` imports in `src/routes.gen.ts`.

## Working with a coding agent

A coding agent that hasn't read these docs writes what it knows from Next.js or React Router: a `page.tsx` in a folder, or a `loader` export. In Bartok Pages, a page is a file whose name ends with `.page.tsx`, and it loads its data in a `serverLoad`, a `clientLoad`, or a `load`. The docs are installed with the package, along with an index for agents, `llms.txt`. The renderer's readme and Bartok's docs are installed too. Add this to your project's `AGENTS.md`, or to the instructions file that your agent reads:

```md
This app is built with Bartok Pages and React. Read `node_modules/@bartokjs/pages/llms.txt` before you write or change a page or a layout. It lists how Bartok Pages differs from other frameworks, and every page of its docs. The pages are in `node_modules/@bartokjs/pages/docs`. See `node_modules/@bartokjs/react/readme.md` for the hooks and the link component.

`src/routes.gen.ts` and `src/routes.client.gen.ts` are generated from the files in `src/routes`. Don't edit them. Vite writes them again when it starts and when the pages change.

The server is a Bartok app, built with the `bartokjs` package. Read `node_modules/bartokjs/llms.txt` before you write or change a route. It lists how Bartok differs from other frameworks, and every page of the docs. The pages are in `node_modules/bartokjs/docs`.
```

With Preact, the renderer's readme is `node_modules/@bartokjs/preact/readme.md`. Your agent then reads the docs for the versions that you installed. Each of the example apps has an `AGENTS.md` like this.

A new project has nothing installed for the agent to read. See [Starting a project with a coding agent](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/docs/starting-with-a-coding-agent.md) for a prompt that has your agent start one from an example, with React or with Preact.
