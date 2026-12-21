# Meta

Meta is what a route says about itself when the app is put together. A hook reads it when a request comes, also a hook that was added before the route. So a plugin can be used once, with what holds for most routes, and single routes say what is different for them.

An entry is defined once, with the type of its value and, if it has one, a default:

```ts
import { bartok, defineMeta, meta, text } from "bartokjs";

const bodyLimit = defineMeta(1_000_000);

const app = bartok()
  .beforeHandler((ctx) => check(ctx.request, bodyLimit.get(ctx)))
  .post("/notes", () => text("saved"))
  .post("/files", meta(bodyLimit, 50_000_000), () => text("stored"));
```

The hook is given 1,000,000 for `/notes` and 50,000,000 for `/files`.

- **Setting.** `meta(entry, value)` is a chain that sets an entry and does nothing else, to give to one route or to `use`. `.meta(entry, value)` is the same as a call on an app, a plugin or a chain. Either way it applies to the routes that come after it, as hooks do: a group keeps it to itself, a plugin passes it on.
- **Reading.** `entry.get(ctx)`, anywhere there is a context. It gives the value for the route of that context, or the default where nothing has set one. Without a default it gives `undefined` there, and the type says so.
- **The last one counts.** A function in place of a value is given what the entry is at that point and returns what it is to be, which is how a route changes one field of an object. An entry whose value is itself a function is therefore set with a function that returns it.
- **The entry is the object.** Whoever defines an entry decides who can read and set it, by exporting it or not. An entry can be given a description as the second argument (`defineMeta(1_000_000, "bodyLimit")`), which is `entry.description` for tools that list meta, as the description of a `Symbol` is: nothing finds an entry by it, and two with the same description are two entries.
- **A default that is an object is frozen**, since every route without a value of its own gets the same one.
- **It is fixed when the handler is made.** A request for a route without meta pays nothing for the feature, and the types of a chain do not change when meta is set.

`schema()` writes what it checks with into the entry `routeSchemas`, with the slots `body`, `query` and `params`. A body parser writes `bodyTypes` there: the content types that it takes, as its `contentTypes` has them, each with the schema that it checks a body of that type with, or `undefined`. For `parseBody()` those are the content types of all its parsers. It is there for tools that describe an app. Nothing reads it to decide what to check, so setting it by hand checks nothing.

A plugin with a helper for single routes looks like this:

```ts
const cacheOptions = defineMeta<CacheOptions>();

export const cache = (defaults: CacheOptions) =>
  chain()
    .meta(cacheOptions, defaults)
    // Not `afterHandler`: a file or a stream never reaches one.
    .afterSerialization((response, ctx) => {
      const options = cacheOptions.get(ctx);
      if (options) {
        response.headers.set("cache-control", `max-age=${options.maxAge}`);
      }
    });

export const cached = (overrides: Partial<CacheOptions>) =>
  meta(cacheOptions, (current) => ({
    maxAge: 0,
    ...current,
    ...overrides,
  }));

const app = bartok()
  .use(cache({ maxAge: 60 }))
  .get("/a", () => text("a"))
  .get("/b", cached({ maxAge: 3600 }), () => text("b"));
```
