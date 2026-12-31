# Writing a plugin

A layout can put a provider around its pages. It can't add a route, run a hook before the pages that aren't under it, or write into the document while the page streams, and a package can't add a layout to your app. A library that integrates with Bartok Pages needs some of these: a query cache that sends its data with the stream, a CSS-in-JS library that collects its styles while the server renders, or an authentication package with its own routes.

A plugin provides them. It's a Vite plugin that names up to six modules in its `api.bartokPages`, and the generated routes import those modules:

```ts
// vite.config.ts
import { fileURLToPath } from "node:url";
import type { PagesApi } from "@bartokjs/pages/vite";
import { pages } from "@bartokjs/react/vite";
import react from "@vitejs/plugin-react";
import { vavite } from "vavite";
import { defineConfig, type Plugin } from "vite";

const file = (name: string) =>
  fileURLToPath(new URL(`src/queries/${name}`, import.meta.url));

const queries: Plugin = {
  name: "queries",
  api: {
    bartokPages: {
      serverServices: { module: file("server.ts"), export: "services" },
      serverRender: { module: file("server.ts"), export: "render" },
      clientServices: { module: file("browser.ts"), export: "services" },
      clientHooks: file("browser.ts"),
    } satisfies PagesApi,
  },
};

export default defineConfig({
  plugins: [react(), pages(), queries, vavite()],
});
```

| Module           | What it exports                                                          |
| ---------------- | ------------------------------------------------------------------------ |
| `serverHooks`    | A Bartok chain. Its hooks run before the hooks of every page's levels.   |
| `serverRoutes`   | A Bartok plugin or app. Its routes are added to the server with `pages`. |
| `serverRender`   | A function that's called for each document that the server renders.      |
| `serverServices` | A factory of services for a request.                                     |
| `clientHooks`    | An object with the plugin's hooks for the browser.                       |
| `clientServices` | A factory of services for the browser.                                   |

A module is an absolute file path or a package specifier (`"my-plugin/server"`), so a plugin can be a package, or a few of the app's files, as above. A string names the module's default export, and `{ module, export }` names another export. When several plugins have the same kind of module, they apply in the order of Vite's `plugins`.

The browser entry passes the plugins' hooks and the factories of the browser's services to `start()`, as in [Setup](setup.md). `start()` throws when a plugin has either for the browser and the entry doesn't pass them.

The plugin above is TanStack Query with a client for each request, and its two files are shown below. The client is a [service](services.md) on both sides, named `queries`. A page's `serverLoad` can start a query and return without waiting for it. The page streams, the part that needs the query waits for it, and the query's data is sent to the browser just before that part. A `load` can fill the client on both sides; see [Filling the cache in a load function](using-a-query-library.md#filling-the-cache-in-a-load-function).

```ts
// src/queries/server.ts
import {
  dehydrate,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import type { ServerRender } from "@bartokjs/pages";

// A client for each request, created when the request first reads it.
export const services = () => ({ queries: new QueryClient() });

type Services = ReturnType<typeof services>;

export const render: ServerRender<unknown, unknown, Services> = (
  _ctx,
  { nonce, services },
) => {
  const client = services.queries;
  const sent = new Set<string>();
  // For an app that has a content security policy with a nonce.
  const nonced = nonce === undefined ? "" : ` nonce="${nonce}"`;

  return {
    wrap: { component: QueryClientProvider, props: { client } },
    // The queries that got their data since the last part was sent.
    beforeFlush() {
      const fresh = client
        .getQueryCache()
        .getAll()
        .filter(
          (query) =>
            query.state.status === "success" && !sent.has(query.queryHash),
        );
      if (fresh.length === 0) return;
      for (const query of fresh) sent.add(query.queryHash);

      const state = dehydrate(client, {
        shouldDehydrateQuery: (query) => fresh.includes(query),
      });
      // `<` is escaped, so that no data can end the script.
      const json = JSON.stringify(state).replace(/</g, "\\u003c");
      return `<script${nonced}>(self.__queries??=[]).push(${json})</script>`;
    },
  };
};
```

```ts
// src/queries/browser.ts
import {
  hydrate,
  QueryClient,
  QueryClientProvider,
  type DehydratedState,
} from "@tanstack/react-query";
import type { ClientHooks } from "@bartokjs/pages/client";

declare global {
  interface Window {
    __queries?: { push(state: DehydratedState): unknown };
  }
}

const client = new QueryClient({
  defaultOptions: { queries: { staleTime: 60_000 } },
});

// The browser's client, by the name that the request's client has.
export const services = () => ({ queries: client });

const hooks: ClientHooks = {
  beforeStart() {
    // The data that arrived before this script ran, and then the data of
    // each later part, when its script runs.
    const waiting = (window.__queries ?? []) as DehydratedState[];
    for (const state of waiting) hydrate(client, state);
    window.__queries = { push: (state) => hydrate(client, state) };
  },
  wrap: { component: QueryClientProvider, props: { client } },
};

export default hooks;
```

```tsx
// src/routes/report.page.tsx
import { useSuspenseQuery } from "@tanstack/react-query";
import { Suspense } from "react";
import type { Levels } from "../routes.gen.ts";
import { report, reportOf } from "./report.ts";

type Level = Levels["report.page"];

export function serverLoad({ ctx, services }: Level["serverLoad"]) {
  // Started and not awaited. A request for the page's data doesn't render
  // anything, so it starts nothing.
  if (!ctx.request.path.startsWith("/_app/data/")) {
    // An error is the component's to show: the query keeps it.
    void services.queries
      .query({ queryKey: ["report"], queryFn: () => reportOf(ctx) })
      .catch(() => {});
  }

  return {};
}

export default function ReportPage() {
  return (
    <Suspense fallback={<p>Loading the report…</p>}>
      <Report />
    </Suspense>
  );
}

function Report() {
  // On the server, this is the query that the load started. In the browser,
  // it has the data that the server sent, and it calls the server query
  // after a navigation.
  const { data } = useSuspenseQuery({
    queryKey: ["report"],
    queryFn: ({ signal }) => report(undefined, { signal }),
  });

  return <p>{data.summary}</p>;
}
```

## Hooks and routes on the server

`serverHooks` is a chain, like a layout's `serverHooks`, and it runs before the outermost layout's chain. Its hooks run for a page's document, for the page's data, for a server form, and for a mutation or a query. Every level's `ctx` type has what the chain adds. The chain can require what the app adds before `pages`; see [The app's context in the pages' types](app-context.md).

The hooks don't apply to the app's other routes. They also don't make the browser send a request: After a navigation, a page whose levels export nothing for the server is shown without a request to the server, so the plugin's hooks don't run for it. A guard for such a page belongs in a layout's `serverHooks`.

A plugin that has to change the document as a whole adds an `afterSerialization` hook to this chain. The hook receives every response of the pages (a document, a page's data, a server function's result), so check the `content-type` header for `text/html`. A document's `body` is a string for a page that isn't streamed, and an async iterable of bytes for one that is. To change it, return a new response with the same status and headers: `new BartokResponse(wrapped, { status: response.status, headers: response.headers })`. A chunk of a stream can end in the middle of a tag, so `beforeFlush()` is the better choice for HTML that goes between two parts.

`serverRoutes` is a Bartok plugin or an app, which the generated `pages` uses before the pages. An app's hooks apply to its own routes only. A plugin's hooks keep applying, as with any `use()`: to the pages, and to the routes that the app adds after `pages`.

## Hooks for a server-rendered document

Bartok Pages calls a `serverRender` function once for each document that the server renders, before it renders the page. Its arguments are the request's context, and an object with the document's `nonce` and the request's `services`. A returned promise is awaited. The function returns nothing, or an object with any of these:

- **`wrap`** is a component and its props, rendered around the whole page with the page as its children. The first plugin's component is the outermost. Put what the component needs from the request into its props.
- **`head()`** returns HTML for the document's head. It's called once, after the page is rendered, or after the first part of a streamed page is rendered. The HTML goes after the tags of the levels' `head` exports and after the page's style sheets. The browser doesn't change it on a navigation.
- **`beforeFlush()`** returns HTML to send before the next part of the page. It's called before the page's HTML is sent, and for a streamed page, again before each later part. The first time, the HTML goes before the root element. After that, it goes inside the root element, between two parts, so write a `<script>` or a `<style>` there, and not an element of the page. A script runs before the browser parses the part after it.

`head()` and `beforeFlush()` return HTML that's written as it is, so escape the data that you put into it.

`nonce` is the nonce of the app's [content security policy](content-security-policy.md), or `undefined` when the request has none. Write it as the `nonce` attribute of every `<script>` and `<style>` that the two functions return, as the example above does. Without it, the browser blocks them when the app has such a policy. The value is base64, so it needs no escaping.

`services` has the request's [services](services.md), the app's and every plugin's. The third type argument of `ServerRender` is the type of the services that the function reads, which is usually what the plugin's own factory returns.

The function isn't called for a page's data, or for a client-rendered page, which has a shell for its document. A page that isn't streamed has one part: With Preact, or with `stream: false` in a level's `renderOptions`, `beforeFlush()` is called once, after everything is rendered. An error that the function throws results in a 500 response without a page, and so does an error that the `wrap` component throws. A `Boundary` can't catch it, because the component is outside every level.

## Hooks in the browser

`clientHooks` is an object with any of these:

- **`beforeStart({ services })`** is called once, before the page is hydrated or rendered, with the browser's services. A returned promise is awaited. The second type argument of `ClientHooks` is the type of the services that the hook reads.
- **`wrap`** is a component and its props, rendered around every page. When the plugin's `serverRender` returns a `wrap` too, the two must render the same HTML.
- **`onNavigation(url)`** is called when a page is on the screen: the document's first page, and then the page of each navigation. It isn't called when a page's data is refetched.

A [single-page app](single-page-apps.md) has no server, so the build fails when a plugin has one of the four server-side modules there. `clientHooks` and `clientServices` work as they do in an app with a server.

## Services

`serverServices` and `clientServices` are factories, like the app's own: The server's is called with the request's context when a request first reads its services, and the browser's is called once, when the app starts. Each returns an object with the services by their names. See [Services](services.md) for where an app reads them.

- **The context of the server's factory has what the plugin's `serverHooks` added**, and what the app adds before `pages`. For an object that a hook or a server function uses too, create it in the plugin's `serverHooks` (`derive("queries", …)`), and return it from the factory (`(ctx) => ({ queries: ctx.queries })`).
- **The plugins' factories are called before the app's**, in the order of Vite's `plugins`. A later factory's service replaces an earlier one's with the same name, so choose a name that an app is unlikely to use for something else.
- **The generated routes type the services from the factories' return types.** A page reads the plugin's service as `services.queries`, with its type, and nothing has to be declared.
- **A component that the plugin renders can read them with the renderer's `useServices()`**, the `wrap` component too.

## Options for a plugin's module

A plugin that accepts options passes them on with the module: `{ module, export, options }`. The export is then a function. The generated file calls it once with the options when the file is loaded, and uses the return value as the chain, the routes, the function, the hooks, or the factory. The options are written into the generated file as JSON.

```ts
// In the plugin: api.bartokPages
clientHooks: { module: "my-plugin/browser", options: { staleTime: 60_000 } },

// my-plugin/browser
export default function hooks(options: { staleTime: number }): ClientHooks {
  // …
}
```

## Pages in another file format

A page or a layout can be a file that a Vite plugin compiles, such as an MDX file or a Markdown file. Bartok Pages generates the routes before any plugin compiles a file, and it only reads the exports of a `.js`, `.jsx`, `.ts`, or `.tsx` file itself. For any other file, the generated routes only have the component, unless a plugin reports the file's exports with `levelExports` in its `api.bartokPages`:

```ts
// vite.config.ts
import { exportsOf, type PagesApi } from "@bartokjs/pages/vite";
import { pages } from "@bartokjs/react/vite";
import { compile } from "@mdx-js/mdx";
import mdx from "@mdx-js/rollup";
import react from "@vitejs/plugin-react";
import { vavite } from "vavite";
import { defineConfig, type Plugin } from "vite";

const mdxPages: Plugin = {
  name: "mdx-pages",
  api: {
    bartokPages: {
      async levelExports(file, source) {
        if (!file.endsWith(".mdx")) return;
        return exportsOf(String(await compile(source)), file, "js");
      },
    } satisfies PagesApi,
  },
};

export default defineConfig({
  plugins: [{ enforce: "pre", ...mdx() }, mdxPages, react(), pages(), vavite()],
});
```

With this plugin, an MDX page can export a `serverLoad`, and its content receives the data as `props`:

```mdx
export function serverLoad() {
  return { version: "1.2.0" };
}

# Release notes

The current version is {props.version}.
```

- **`levelExports(file, source)` returns the names of the file's exports**, or `undefined` for a file in a format that the plugin doesn't compile. `file` is the path from Vite's root, and `source` is the file's text. The function can return a promise. The component (`default`) is implied, and a name that a page or a layout can't export is ignored, so the function can return every export of the module. It's called for each page and layout that isn't a `.js`, `.jsx`, `.ts`, or `.tsx` file, each time the routes are generated.
- **`exportsOf(code, file, lang)`** from `@bartokjs/pages/vite` returns the names that JavaScript or TypeScript code exports. Call it with the output of the format's compiler, as above, or with the script block of a single-file component. `lang` is `"js"`, `"jsx"`, `"ts"`, or `"tsx"`, for code whose language the file's name doesn't indicate. Give the compiler the same options as the format's Vite plugin, so that both produce the same exports.
- **The compiled module must have the exports that the function returned.** The generated routes depend on eight exports: `serverHooks`, `serverBeforeLoad`, `serverLoad`, `load`, `clientLoad`, `beforeLoad`, `clientBeforeLoad`, and `common`. When the module that Vite compiles has one of them and the function didn't return it, or the other way around, the build fails, and so does the request for the module in development. Without a plugin that reports a file's exports, the build fails when the file has one of the seven.
- **`head`, `boundaryHead`, `Boundary`, and `renderOptions` need no plugin.** Bartok Pages reads them from the module when it renders a page. So an MDX page can set its title from its frontmatter without `levelExports`: With [remark-mdx-frontmatter](https://github.com/remcohaszing/remark-mdx-frontmatter), the frontmatter is the module's `frontmatter` constant, and the file can have `export const head = { title: frontmatter.title };`.
- **TypeScript reads such a file's types from the app's declaration for the format**, such as `@types/mdx`. When the declaration doesn't have a load function or `common`, the level's props are typed without that data, and the app still type-checks. A `serverHooks` or a `serverBeforeLoad` export must be in the declaration, because the context types of the levels inside depend on it.
