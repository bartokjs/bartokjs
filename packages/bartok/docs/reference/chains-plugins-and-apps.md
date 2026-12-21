# Chains, plugins and apps

Hooks are added to a chain, to a plugin or to an app. The three have the same hooks, and differ in whether they have routes and in what `use` makes of them.

|            | What it has       | What `use` does with it                                                                         |
| ---------- | ----------------- | ----------------------------------------------------------------------------------------------- |
| `chain()`  | Hooks.            | Its hooks go on applying in the chain that uses it.                                             |
| `plugin()` | Hooks and routes. | As if its calls were written in that place: its routes are added, and its hooks go on applying. |
| `bartok()` | Hooks and routes. | Its routes are added. Its hooks stay with its own routes.                                       |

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

- **What a chain needs is in its type**, as the type argument of the function that starts it, and `use` checks it: using `notes` in an app without a `db` in its context is a type error at the `use`. Without the argument a chain needs the request and nothing else (`BaseContext`).
- **A prefix.** `use("/notes", other)` puts the routes of an app or a plugin under a path.
- **A function** given to `use` is a middleware; see [Middleware](hooks.md#middleware).
- **"Plugin" is also the loose word,** here and probably wherever these are talked about: what is made to be used by an app is called a plugin, whether it has routes or not. `cors()` gives a chain, and is a plugin in that sense. Where the difference matters, the text says which one it is. An app that another app uses is a subapp.
- **A chain uses chains alone.** An app or a plugin in it is a type error, and throws: its routes would have nowhere to go. Start with `plugin()` for a chain that uses one.
- **A group.** `useGroup((group) => group.use(loggedIn).get(…))`, also with a prefix, is for routes with hooks of their own that are written in place: the hooks that the group adds stay in the group.
- **What is used is taken as it is then.** A chain that is changed after it was used is not changed where it was used. `fork()` gives a copy to go on from.
- **A handler.** `app.createHandler(options?)` makes the function that an adapter or `serve()` runs; `serve(app)` calls it for you. A chain is finished with `createHandler((ctx) => response)`, for where the routes are somewhere else, such as in the names of files.
