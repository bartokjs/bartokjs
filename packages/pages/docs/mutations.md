# Mutations

A mutation is a server function that changes something. The browser calls it with a value, from an event handler, an effect, or a `clientLoad`.

```tsx
import { serverMutation } from "@bartokjs/pages";
import type { Levels } from "../../routes.gen.ts";

const rename = serverMutation(
  Rename,
  async (ctx: Levels["orgs/[org]/layout"]["ctx"], input) => {
    await projects.rename(ctx.params.org, input.id, input.name);
    return { renamed: input.name };
  },
);

export function RenameButton(props: { id: string }) {
  return (
    <button onClick={() => void rename({ id: props.id, name: "Ada" })}>
      Rename
    </button>
  );
}
```

- **Where to write it**: like a server form, as the value of a `const` at the top level of a module, exported or not. The plugin finds it there, and a call to `serverMutation()` anywhere else is a build error.
- **The browser receives a function that sends a request to the server**, and none of the server function's code: The function, the schema if nothing else uses it, and the imports that only they used are removed. The code that sends the request is only imported by a module that has a mutation, so an app without one doesn't include it.
- **Its argument** is a single value, and only with a schema (of any [Standard Schema](https://standardschema.dev) library). The call accepts the schema's input, and the function receives the schema's output. Without a schema, the call accepts no argument, and the function only receives the context: A value that comes over the network has no type until something has validated it. The value is serialized with devalue in both directions, as a page's data is, so a `Date`, a `Map`, and a `Set` arrive as they were sent.
- **Its result** is the function's return value, as the value of the promise. Anything else rejects the call with a `ServerCallError`. The error has `status`, and `data` (what the function refused with, `refused(status, data)`, or what a hook before it refused with, which is the name and the details for a named error), `issues` (what the schema reported), or `redirect`. A call that received no response has the status 0, and the reason as its `cause`. If the function throws, the error is reported on the server, and the status is 500.
- **Only the layouts above its module guard it**, whichever page calls it. Their hooks and their `serverBeforeLoad` functions run before it, and it receives the context that the hooks produced (its type is the layout's `ctx` in `Levels`). The values that a `serverBeforeLoad` returns only go to the `serverLoad` functions, so a mutation reads what it needs from a hook. A mutation in a page's module is behind everything that the page is behind, and a module outside the pages folder counts as a module of that folder itself.
- **Its URL** is `/_app/fn/<id>`. `<id>` is a hash of the module's path and the variable's name, which reveals neither, or the function's own `id` (see [Moving or renaming a server function](deploying-a-new-version.md#moving-or-renaming-a-server-function)).
- **A hook of the app that checks the path doesn't guard it**, because the page's path isn't in the URL. For example, a hook before `pages` that requires a session for every path under `/admin` runs for the pages there, but not for their mutations and queries. Put such a check in the folder's layout. The same applies to the rules of a proxy or a CDN.
- **Its path parameters come from the current page.** The call sends the ones that the mutation's folder has, in the query string (`_params`), and the layouts' hooks and the function have them in `ctx.params`, as they do for a page. Without them, the server rejects the call with a 400. So a mutation under a folder with a parameter is called from a page under that folder, which is a page behind the same layouts. From any other page, the call is rejected before a request is sent. That includes a page in another folder with a parameter of the same name (`teams/[org]` isn't `orgs/[org]`). A mutation with no parameter above it can be called from anywhere.
- **From anywhere else, `at()` names the page**: `rename.at("/orgs/acme")(input)` calls the mutation for the page at that URL, which has to be a page under the mutation's folder (anything else is rejected, again before a request is sent). The URL is resolved as a link on the current page is, so `"../other"` works too.
- **The page's query string isn't sent.** The hooks before the function receive the path's parameters, and no `?tab=2`: A query string changes with what a visitor does on a page, and a query would have a different URL for each one. A hook or a before-load function that reads the query string (for an invitation, or a preview) receives it through `at()`. The query string of the URL that `at()` is given is sent with the call: `rename.at("/orgs/acme?invite=…")(input)`.
- **A redirect**, from a layout whose visitor is no longer signed in or from the function itself, navigates the browser to its target, and rejects the call. With `rename(input, { stay: true })`, the browser stays, and the error has the redirect's target. `signal`, in the same options, aborts the request.
- **The page's data isn't refetched automatically.** After a mutation that changed what the page shows, call `await refetch()` of `useRefetch()`. See [Optimistic updates](#optimistic-updates) for an example.
- **It can't be called on the server**: It throws there. When the server needs the same logic too (a load function that reads what the mutation writes), put it in a plain function that both call. A query can be called on the server; see [Calling a query on the server](queries.md#calling-a-query-on-the-server).
- **A request from another site** has to be rejected by the app: Use Bartok's `csrf()` before the pages. The browser sends a call's value as `application/vnd.devalue+json`. A body with any other content type isn't read, except `application/json`, which earlier versions sent. A form on another site can't send either content type.
- **Not available yet**: a typed refusal (the `data` of a `ServerCallError` is `unknown`), and your own limit for the request body's size (it's 1 MiB).

## Optimistic updates

With React, `useOptimistic` shows a change before the server has saved it. Call the mutation and then `refetch()` in one transition:

```tsx
import { ServerCallError, serverMutation } from "@bartokjs/pages";
import { useRefetch } from "@bartokjs/react";
import { useOptimistic, useState, useTransition } from "react";
import type { Levels } from "../routes.gen.ts";

type Level = Levels["links.page"];

export async function serverLoad() {
  return { links: await links.all() };
}

const addLink = serverMutation(NewLink, async (ctx: Level["ctx"], input) => {
  await links.add(input.url);
});

export default function Links(props: Level["props"]) {
  const { refetch } = useRefetch();
  const [, startTransition] = useTransition();
  const [failed, setFailed] = useState(false);
  const [shown, addOptimistic] = useOptimistic(
    props.links,
    (links, url: string) => [...links, { url }],
  );

  function add(url: string) {
    startTransition(async () => {
      addOptimistic(url);
      try {
        await addLink({ url });
      } catch (error) {
        // After a redirect, the browser is navigating to its target.
        setFailed(!(error instanceof ServerCallError && error.redirect));
        return;
      }

      await refetch();
    });
  }

  return (
    <main>
      <ul>
        {shown.map((link) => (
          <li key={link.url}>{link.url}</li>
        ))}
      </ul>
      <button onClick={() => add("https://example.com")}>Add</button>
      {failed && <p role="alert">The link wasn't saved.</p>}
    </main>
  );
}
```

- **React shows the optimistic list while the transition runs.** The transition ends when `refetch()` resolves. React then renders the page with the refetched data and removes the optimistic item at the same time, so the list never shows the old data in between.
- **Catch the mutation's error in the transition.** React rethrows an error that the transition didn't catch while it renders, and the page's boundary replaces the page. In the `catch` block, the transition ends without a refetch, and React removes the optimistic item.
- **A second change can be saved while the first one's refetch is in flight.** Its `refetch()` resolves with a request that's sent after the one in flight, so its transition ends with data that has both changes.
- **A redirect rejects the call too**, with its target in the error's `redirect`, and the browser navigates there. For example, a layout that requires a session redirects the mutation to the sign-in page when the session has ended. The example shows no message for a redirect.
- **A redirected refetch** also navigates the browser to the redirect's target, for example when the session ended after the mutation. `refetch()` then resolves to nothing, the transition ends, and React shows the target page.
