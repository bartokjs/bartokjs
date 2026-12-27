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
export function serverLoad(ctx: Level["ctx"]) {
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
- **No request is sent on the server.** A `useQuery` only fetches in the browser. A `useSuspenseQuery` fetches while it's rendered, on the server too, and a server function can't be called there (it throws). So on a server-rendered page, use it for a query that the page's `serverLoad` has put into the client, in the library's way above. The query has its data then, and it fetches nothing. On a client-rendered page (`mode: "client"`), it works as it does anywhere. A `serverLoad` that awaits the query holds the whole page back. To start the query there and send its data while the page streams, see [Writing a plugin](writing-a-plugin.md).
- **On Fastly Compute, the app has to provide an `AbortController`.** The library creates one for each query that it runs, also in a `serverLoad` that fills a client, and Fastly's runtime doesn't have one (`@fastly/js-compute` 4.4). A polyfill that the service's entry imports before anything else is enough (`import "abortcontroller-polyfill/dist/abortcontroller-polyfill-only"`). The polyfill can't abort any of the platform's own requests, because Fastly's `fetch` doesn't accept a signal. It only lets code that's written for any platform run.
- **A rejected call is the library's error**: a `ServerCallError`, with the status, the data that the function refused with, and the issues that a schema reported (`mutation.error.issues`). A redirect before the function (from a layout whose visitor is no longer signed in) navigates the browser to its target, as for any call, unless the call has `stay`.
- **You write the query keys yourself**, as the library expects. A query's argument belongs in its key (`["found", word]`).
- **With Preact**, the library is one that's written for React. The readme of `@bartokjs/preact` shows how to make it use Preact (`"react": "npm:@preact/compat"` in `package.json`).
