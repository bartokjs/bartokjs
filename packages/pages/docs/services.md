# Services

A typed client for the app's API, a query client, or the client of a third-party API is an object that an app creates once in the browser. On the server, it has to be created for each request: An object in a module there is shared by every visitor, and the server's object often needs the request, for the visitor's cookies. A [`load`](loading-data-on-both-sides.md) and a component run on both sides, so they need the object of the side that they run on.

Services are such objects. The app has a factory for each side, and Bartok Pages calls the server's for a request and the browser's once:

```ts
// src/services.server.ts
import { createClient } from "bartokjs/client";
import { selfFetch } from "bartokjs/fetch";
import type { CtxOf } from "@bartokjs/pages";
import type { api } from "./api.ts";
import type { shared } from "./shared.ts";

export default function services(ctx: CtxOf<typeof shared>) {
  return {
    // Requests the app itself, with the visitor's cookies.
    api: createClient<typeof api>({ fetch: selfFetch(ctx) }),
  };
}
```

```ts
// src/services.client.ts
import { createClient } from "bartokjs/client";
import type { api } from "./api.ts";

export default function services() {
  return { api: createClient<typeof api>() };
}
```

```ts
// vite.config.ts
pages({
  serverServices: "src/services.server.ts",
  clientServices: "src/services.client.ts",
});
```

Every load function and before-load function has the services of its side in its argument, and a component reads them with the renderer's `useServices()`:

```tsx
// src/routes/links/[slug].page.tsx
import { refused } from "@bartokjs/pages";
import { useServices } from "@bartokjs/react";
import type { Levels, Services } from "../../routes.gen.ts";

type Level = Levels["links/[slug].page"];

export async function load({ services, params }: Level["load"]) {
  const result = await services.api.get("/api/links/{slug}", { params });
  if (result.status !== 200) return refused(result.status);

  return { link: result.body };
}

export default function LinkPage(props: Level["props"]) {
  const { api } = useServices<Services>();

  return (
    <button
      onClick={() =>
        void api.delete("/api/links/{slug}", {
          params: { slug: props.link.slug },
        })
      }
    >
      Delete {props.link.slug}
    </button>
  );
}
```

The browser entry passes the browser's factories to `start()`, as in [Setup](setup.md): `start({ routes, find, renderer, hooks, services })`. `start()` throws when the app has services for the browser and the entry doesn't pass them.

## The two factories

- **`serverServices` and `clientServices` are paths from Vite's root.** A string names the module's default export, and `{ module, export }` names another export. The server's factory can be in a [`*.server.*` file](server-only-and-client-only-files.md), and the browser's in a `*.client.*` file: The server only imports the types of the browser's module, and the browser doesn't import the server's module at all.
- **The server's factory is called once for a request, when the request's services are first read.** A request that reads no service doesn't call it. A page's data, a server form, and each request that the app sends into itself (`selfFetch()`, a server query that the server calls) are requests of their own, with their own services.
- **The server's factory receives the request's context.** Type its parameter with what the app adds before `pages`: `CtxOf<typeof shared>` for an app with a [`context` module](app-context.md), and `BaseContext` otherwise. A layout's hooks may not have run yet when the factory is called, so don't read what they add.
- **The browser's factory is called once, when the app starts**, before the first page is hydrated or rendered. Its services last as long as the document does.
- **A factory returns an object with the services by their names.** Give a service the same name on both sides, as `api` has above. A side can have a service that the other side doesn't have.
- **Nothing serializes a service**, so it can be a class instance, a function, or a connection.

## Where services are available

- **In the argument of every load function and before-load function**, as `services`: the request's services for a `serverLoad` and a `serverBeforeLoad`, the browser's for a `clientLoad` and a `clientBeforeLoad`, and those of the side that it runs on for a `load` and a `beforeLoad`.
- **In a component**, from the renderer's `useServices()`: the request's services while the server renders the page, and the browser's services in the browser. An event handler and an effect only run in the browser, so they always have the browser's. The hook throws outside a page.
- **In a [plugin](writing-a-plugin.md)**: A `serverRender` function and a `beforeStart` hook receive them.
- **Not in a hook, a server form, a mutation, or a query.** Those receive the request's context. See [A service that a hook or a server function also uses](#a-service-that-a-hook-or-a-server-function-also-uses) below.
- **Not in a `head` function.** A `head` function is made of the page's data.

## The services' types

The generated routes export three types:

| Type             | What it has                                                    |
| ---------------- | -------------------------------------------------------------- |
| `ServerServices` | What the server's factory returns.                             |
| `ClientServices` | What the browser's factory returns.                            |
| `Services`       | The services that both sides have, for code that runs on both. |

The argument types of a level (`Levels["…"]["serverLoad"]`, `["clientLoad"]`, `["load"]`, and the three before-load types) have the right one, so `services` in a load function needs no annotation. A component names the type itself: `useServices<Services>()`.

- **`Services` only has the names that both factories return.** A service's type there is the union of its two types. For the typed client above, both sides return the same type.
- **A component that only runs in the browser can ask for `ClientServices`**, such as the content of a [`<ClientOnly>`](rendering-modes.md) or a [client-rendered page](rendering-modes.md).
- **Don't render a value that differs between the two sides.** The server renders with the request's services and the browser hydrates with its own, so text that comes from a service must be the same on both sides.
- **Type a client of the app's API with the API's routes, and not with the whole app.** Here, `api` is the app or the plugin that has the API's routes (`bartok().get("/api/links/{slug}", …)`), which the entry adds with `.use(api)` beside the pages. The whole app's type includes the pages, whose types include what each `load` returns, so a client of that type in a `load` is a circular type.

## A service that a hook or a server function also uses

A hook, a server form, a mutation, and a query receive the request's context and not its services. For an object that they use too, create it in a hook of the chain before the pages, and return it from the server's factory:

```ts
// src/shared.ts
export const shared = chain<BaseContext>().derive("flags", (ctx) =>
  flagsFor(ctx.request),
);

// src/services.server.ts
export default function services(ctx: CtxOf<typeof shared>) {
  return { flags: ctx.flags };
}
```

A server function then reads `ctx.flags`. A `load` reads `services.flags` on both sides, where the browser's factory returns the browser's feature flags. A `derive` hook runs for every request, so only create an object there that's cheap to create.

## Services or a before-load function's return value?

A layout's `beforeLoad` also returns values for the `load`s under it (`locals`; see [A before-load function on both sides](loading-data-on-both-sides.md#a-before-load-function-on-both-sides)). The two differ in how long a value lasts and in who receives it:

- **A service is created once for a request, and once in the browser.** A `beforeLoad` runs for each navigation, so an object that it returns is created again each time. A cache has to be a service, or it's empty on every page.
- **Every load function, before-load function, and component receives the services.** A `beforeLoad`'s return value only reaches the `beforeLoad`s and the `load`s under its layout.
- **A `beforeLoad` knows the page.** Its argument has `params` and `url`, so its return value is the place for something that depends on them, such as the organization that a path parameter names.

## Services from a plugin

A [plugin](writing-a-plugin.md) can have factories of its own (`serverServices` and `clientServices` in its `api.bartokPages`). The plugins' factories are called first, in the order of Vite's `plugins`, and then the app's. When two factories return a service with the same name, the later one replaces the earlier one, so an app can replace a plugin's service. The three types have every factory's services.

## Single-page apps

A [single-page app](single-page-apps.md) has no server, so it only has `clientServices`, and the build fails with `serverServices`. `Services` is `ClientServices` there.
