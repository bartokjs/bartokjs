# Chains, plugins, and apps

You add hooks to a chain, to a plugin, or to an app. All three have the same hooks. They differ in whether they have routes, and in what `use` does with them.

|            | What it has       | What `use` does with it                                                                         |
| ---------- | ----------------- | ----------------------------------------------------------------------------------------------- |
| `chain()`  | Hooks.            | Its hooks keep applying in the chain that uses it.                                              |
| `plugin()` | Hooks and routes. | The same as writing its calls in that place: Its routes are added, and its hooks keep applying. |
| `bartok()` | Hooks and routes. | Its routes are added. Its hooks only apply to its own routes.                                   |

```ts
import { bartok, chain, json, type BaseContext } from "bartokjs";

// Hooks for whoever uses it.
const session = chain<BaseContext & { db: Db }>().derive("user", (ctx) =>
  ctx.db.users.byRequest(ctx.request),
);

// An app of its own: it says what it needs of the context, and can be tested alone.
const notes = bartok<BaseContext & { db: Db }>()
  .use(session)
  .get("/", (ctx) => json(ctx.db.notes.list()))
  .get("/{id}", (ctx) => json(ctx.db.notes.get(ctx.params.id)));

const app = bartok()
  .decorate("db", createDb())
  .use("/notes", notes) // GET /notes and GET /notes/{id}
  .get("/health", (ctx) => {
    // No ctx.user here: the session is a hook of the notes.
    return json({ ok: true });
  });
```

- **A chain's requirements are in its type**, as the type argument of the function that creates it, and `use` checks it: Using `notes` in an app without a `db` in its context is a type error at the `use` call. Without the type argument, a chain only requires the request (`BaseContext`).
- **Inside an app's or a plugin's `use()` call, TypeScript infers the context of a chain that's created there.** In `app.use(rateLimit({ …, key: (ctx) => ctx.user.id }))`, `ctx` has the type of the app's context at that point, and `rateLimit()` needs no type argument. That applies to every function that returns a chain and takes the context as a type parameter, like `rateLimit()`, `cache()`, `session()`, and `tracing()`. TypeScript only infers the context in that position: A chain in a variable, in another chain's `use()` call, or in a route's arguments needs the type argument.
- **A prefix is optional.** `use(other)` adds an app's routes at their own paths, and `use("/notes", other)` puts them under a path. A prefix is literal text: `use("/users/{user}", other)` throws, because a prefix can't have a parameter. Write the parameter in the patterns of the app's own routes instead. Only an app can be used under a prefix. A plugin's hooks and a chain's hooks apply to the routes after them, whatever the paths of those routes, so `use("/api", cors())` is a type error, and it throws. A plugin whose routes can be moved has an option for it, as `openapi({ path })` does.
- **A function** passed to `use` is a middleware; see [Middleware](hooks.md#middleware).
- **"Plugin" is also the everyday word,** here and probably wherever people talk about these: Anything that's made to be used by an app is called a plugin, whether it has routes or not. `cookie()` returns a chain, and it's a plugin in that sense. Where the difference matters, the text says which one it means. An app that another app uses is a subapp.
- **A chain can only use chains.** Using an app or a plugin in a chain is a type error, and it throws, because the routes would have nowhere to go. Start with `plugin()` if a chain has to use one.
- **Only apps and plugins have a [route hook](route-hooks.md).** `onRoutesResolved` receives the routes that come after it, and a chain has none. `cors()`, `localizedRoutes()`, and `openapi()` have a route hook, so they return plugins: A chain can't use them, and they can't be given to a single route. To use one of them for a single route, put the route in a group.
- **A group.** `useGroup((group) => group.use(loggedIn).get(…))`, with or without a prefix, is for routes that are written in place and have their own hooks: The hooks that the group adds stay in the group.
- **`use` takes what it's given as it is at that moment.** Changing a chain after it was used doesn't change it where it was used. `fork()` returns a copy to continue from.
- **A handler.** `app.createHandler(options?)` creates the function that an adapter or `serve()` runs, and `serve(app)` calls it for you. A chain is finished with `createHandler((ctx) => response)`, for when the routes are defined somewhere else, like in file names.
