# Using a query library

A mutation and a query are functions that return promises, so a library that caches responses in the browser can use them as its fetch functions. [TanStack Query](https://tanstack.com/query) is one such library, with React and with Preact. Create its client in a layout, around the pages that use it:

```tsx
// src/routes/(app)/layout.tsx
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

export default function AppLayout(props: { children: ReactNode }) {
  // Created in the component's state: On the server, each request gets its
  // own client. In the browser, the client is kept across navigations.
  const [client] = useState(
    () =>
      new QueryClient({ defaultOptions: { queries: { staleTime: 60_000 } } }),
  );

  return (
    <QueryClientProvider client={client}>{props.children}</QueryClientProvider>
  );
}
```

```tsx
// src/routes/(app)/projects.page.tsx
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { addProject, listProjects, projectsOf } from "./projects.ts";

// The server renders the page with the projects. It calls the app's own
// function, and not the query.
export function serverLoad({ ctx }: Level["serverLoad"]) {
  return { projects: projectsOf(ctx) };
}

export default function ProjectsPage(props: Level["props"]) {
  const client = useQueryClient();
  const list = useQuery({
    queryKey: ["projects"],
    queryFn: ({ signal }) => listProjects(undefined, { signal }),
    initialData: props.projects,
  });
  const add = useMutation({
    mutationFn: (name: string) => addProject({ name }),
    onSuccess: () => client.invalidateQueries({ queryKey: ["projects"] }),
  });
  // …
}
```

- **Call a server function inside a function that you give the library, and don't give it to the library directly.** The library calls its functions with its own arguments, which aren't the server function's arguments, and the types reject it (`queryFn: listProjects`, `mutationFn: addProject`). Pass the signal that the library gives a query on to the call. The request of a query that nobody is waiting for any more is then aborted.
- **The server renders with its own data, and the browser's client starts with it.** There are two ways to do that. One is shown above, where the return value of a `serverLoad` is the query's `initialData`. The other is the library's own way: The `serverLoad` fills its own client (`await client.query({ queryKey, queryFn: () => projectsOf(ctx) })`) and returns `dehydrate(client)`, which is page data like any other, and the page gives it to a `<HydrationBoundary state={props.state}>` around the components that use the queries. Either way, the browser sends no request when it hydrates the page, as long as the data isn't stale. The library's `staleTime` determines when the data is stale. It's zero unless you set it, and with zero, the browser sends a request at once.
- **A `useQuery` only fetches in the browser.** A `useSuspenseQuery` fetches while it's rendered, on the server too. A plain call of a server query throws there, because the query needs the request's context: Call it as `listProjects.run(ctx, undefined, { signal })`, where `ctx` is what the renderer's `useRequestContext()` returned to the component: the context on the server, and `undefined` in the browser. See [Calling a query on the server](queries.md#calling-a-query-on-the-server). With `asyncContext()` before the pages, the plain call works on the server too; see [Calling a query on the server without a context](queries.md#calling-a-query-on-the-server-without-a-context). Such a call is a request into the app, so the layouts' hooks run for it again. A query that the page's `serverLoad` has put into the client, in the library's way above, costs less: The query has its data then, and it fetches nothing. A `serverLoad` that awaits the query holds the whole page back. To start the query there and send its data while the page streams, see [Writing a plugin](writing-a-plugin.md).
- **What a component fetched on the server has to reach the browser's client**, or the browser fetches it again when it hydrates the page. The plugin of [Writing a plugin](writing-a-plugin.md) sends every query that has its data, whichever code started it.
- **On Fastly Compute, the app has to provide an `AbortController`.** The library creates one for each query that it runs, also in a `serverLoad` that fills a client, and Fastly's runtime doesn't have one (`@fastly/js-compute` 4.4). A polyfill that the service's entry imports before anything else is enough (`import "abortcontroller-polyfill/dist/abortcontroller-polyfill-only"`). The polyfill can't abort any of the platform's own requests, because Fastly's `fetch` doesn't accept a signal. It only lets code that's written for any platform run.
- **A rejected call is the library's error**: a `ServerCallError`, with the status, the data that the function refused with, and the issues that a schema reported (`mutation.error.issues`). A redirect before the function (from a layout whose visitor is no longer signed in) navigates the browser to its target, as for any call, unless the call has `stay`.
- **You write the query keys yourself**, as the library expects. A query's argument belongs in its key (`["found", word]`).
- **With Preact**, the library is one that's written for React. The readme of `@bartokjs/preact` shows how to make it use Preact (`"react": "npm:@preact/compat"` in `package.json`).

## Filling the cache in a load function

A [`load`](loading-data-on-both-sides.md) runs on the server for a document and in the browser for a navigation, so it can fill the query client of the side that it runs on. It needs both clients outside a component. The plugin of [Writing a plugin](writing-a-plugin.md) has them: The request's client is `ctx.queries` on the server, and the plugin's browser module exports the browser's client.

```tsx
// src/routes/(app)/projects.page.tsx
import { useSuspenseQuery } from "@tanstack/react-query";
import { client as browserClient } from "../../queries/browser.ts";
import { listProjects } from "./projects.ts";

export async function load(c: Level["load"]) {
  const client = c.ctx ? c.ctx.queries : browserClient;
  await client.query({
    queryKey: ["projects"],
    queryFn: ({ signal }) => listProjects.run(c, undefined, { signal }),
  });

  return {};
}

export default function ProjectsPage() {
  const { data } = useSuspenseQuery({
    queryKey: ["projects"],
    queryFn: ({ signal }) => listProjects(undefined, { signal }),
  });
  // …
}
```

- **For a document, the request's client has the data before the page is rendered.** The component's query fetches nothing on the server, the plugin sends the data with the document, and the browser's client starts with it. The browser sends no request when it hydrates the page, as long as the data isn't stale.
- **For a navigation, the `load` fills the browser's client.** `client.query()` returns the data that the client already has while that data is fresh, so a second visit to the page sends no request. The library's `staleTime` determines when the data is stale.
- **The `load` can start the query without waiting for it**: `void client.query({ … }).catch(() => {})`, without the `await`. The page is rendered while the query is fetched, and a component that reads the query with `useSuspenseQuery` inside a `<Suspense>` waits for it. On the server, the page streams, and the plugin sends the query's data just before that part. With Preact, the server waits for that part before it sends the document. After a navigation, the part shows its fallback until the data arrives, and the browser sends one request, which the `load` started. The `catch` is there because nothing awaits the promise. The query keeps the error, and the component throws it when it's rendered.
- **The `load` returns no data.** The document has the query's data once, in the plugin's script, and the page's own data is empty.
- **`run(c, …)` takes the argument of the `load`.** On the server, it calls the query with the request's context. In the browser, it calls the query for the page that's loaded; see [Calling a server query](loading-data-on-both-sides.md#calling-a-server-query).
- **Only use the browser's client where `c.ctx` is `undefined`.** The server imports the plugin's browser module with the page, and a client in a module is shared by every request there.
