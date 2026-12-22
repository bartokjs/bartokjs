# Meta

Meta is what a route declares about itself when the app is put together. A hook reads it when a request arrives, even a hook that was added before the route. So you can use a plugin once, with the options that apply to most routes, and individual routes declare what's different for them.

An entry is defined once, with the type of its value and, optionally, a default:

```ts
import { bartok, defineMeta, meta, text } from "bartokjs";

const bodyLimit = defineMeta(1_000_000);

const app = bartok()
  .beforeHandler((ctx) => check(ctx.request, bodyLimit.get(ctx)))
  .post("/notes", () => text("saved"))
  .post("/files", meta(bodyLimit, 50_000_000), () => text("stored"));
```

The hook gets 1,000,000 for `/notes` and 50,000,000 for `/files`.

- **Setting.** `meta(entry, value)` is a chain that sets an entry and does nothing else. Give it to a single route or to `use`. `.meta(entry, value)` is the same thing as a method of an app, a plugin, or a chain. Either way, it applies to the routes that come after it, as hooks do: A group keeps it to itself, and a plugin passes it on.
- **Reading.** Call `entry.get(ctx)` anywhere that has a context. It returns the value for the route of that context, or the default if nothing set a value. Without a default, it returns `undefined` in that case, and the type says so.
- **The last one wins.** If you pass a function instead of a value, it receives the entry's current value and returns the new one, which is how a route changes one field of an object. For that reason, an entry whose value is itself a function has to be set with a function that returns it.
- **The entry is the object.** Whoever defines an entry decides who can read and set it, by exporting it or not. An entry can have a description as the second argument (`defineMeta(1_000_000, "bodyLimit")`). It becomes `entry.description`, for tools that list meta, and it works like the description of a `Symbol`: Nothing looks an entry up by it, and two entries with the same description are still two entries.
- **A default that's an object is frozen**, because every route without its own value gets the same object.
- **Meta is fixed when the handler is created.** A request to a route without meta pays nothing for the feature, and setting meta doesn't change a chain's types.

`schema()` writes the schemas that it validates with into the `routeSchemas` entry, under the keys `body`, `query`, and `params`. A body parser writes `bodyTypes` there: the content types that it accepts, as its `contentTypes` option has them, each with the schema that it validates a body of that type with, or `undefined`. For `parseBody()`, those are the content types of all its parsers. The entry is for tools that describe an app. Nothing reads it to decide what to validate, so setting it by hand validates nothing. What a route declares that it answers with is in three more entries, `routeResponses`, `routeErrors`, and `errorResponses`: see [Declaring responses](declaring-responses.md).

A plugin with a helper for individual routes looks like this:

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
