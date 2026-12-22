# CORS

`cors()` lets scripts from other origins use the routes that come after it. `corsOptions()` changes its options for a single route.

```ts
import { bartok, text } from "bartokjs";
import { cors, corsOptions } from "bartokjs/cors";

const app = bartok()
  .use(cors({ origin: "https://app.example.com", credentials: true }))
  .use(authentication)
  .get("/notes", listNotes)
  .post("/notes", corsOptions({ maxAge: 600 }), addNote)
  .get("/feed", corsOptions({ origin: "*", credentials: false }), feed)
  .get("/internal", corsOptions(false), internal)
  .onNoRoute();
```

- **Preflights are answered for each path, with what its routes allow.** When the handler is created, an `OPTIONS` route is added for every path that has routes after `cors()`. It answers a preflight with the options of the route that the actual request would go to. The response names that request's method, and the other methods of the same path whose routes have the same options. A browser caches the response for every method that it names, so a method that's shared with other origins, or with other headers, isn't among them. In the example above, a preflight for `POST /notes` allows `POST` and can be cached for 600 seconds, and a preflight for `GET` allows `GET, HEAD`. A preflight for a path without routes gets a 404, and a preflight for a method that the path doesn't have isn't allowed. When two patterns match the same path (`POST /files/upload` and `GET /files{+rest}`), a preflight for `GET /files/upload` is answered with the options of the second route, because that's where the request itself would go.
- **A preflight doesn't run the hooks that come after `cors()`.** The browser sends it without credentials, so it must not reach `authentication` above. Use `cors()` before anything that a preflight shouldn't run.
- **A path with its own `OPTIONS` route still uses it, for requests that aren't preflights.** When a path has an `OPTIONS` route, preflights are answered before that route, and every other `OPTIONS` request goes to it. The same applies to a path with a route for every method (`all`). For such a route, a preflight for any method is allowed, or, if the route declares its methods (`corsOptions({ methods: ["GET", "POST"] })`), a preflight for one of those. `methods` is only for such a route. A route for a single method has that method, and creating the handler fails with a `TypeError` if such a route is given `methods`, whether directly, by `cors()`, or by a group. With `corsOptions(false)` on such a route, preflights go to the route as well. They also go to an `OPTIONS` route that's defined before `cors()`: It isn't one of the routes that `cors()` covers, and it receives the preflights of the routes with the same path that come after `cors()`. Define it after `cors()`.
- **Options.**
  - `origin` is `"*"` (the default), a single origin, a list of origins, or a function that receives the origin and the context and returns whether the origin is allowed. The function can return a promise.
  - `credentials` requires the origins to be named. With `"*"`, it's an error that's thrown when the app is defined or when the handler is created.
  - `allowHeaders`: Without it, a preflight is allowed the headers that it asks for. With an empty list, it's allowed none.
  - `exposeHeaders`.
  - `maxAge`, in whole seconds. Any other value is an error, because a browser wouldn't read it.
  - `privateNetworkAccess`.

  A response that already has `Vary: Origin` doesn't get it a second time.

- **`corsOptions()`** changes the options that it's given, and leaves the others as they are. It's a chain like any other: You can give it to a single route, or use it in a group or an app for the routes after it. `corsOptions(false)` turns CORS off for a route. Its responses get no CORS headers, preflights don't allow its method, and a path that only has such routes gets no `OPTIONS` route.
- **Error responses get the headers.** So does the response to a request that no route matches, if `onNoRoute` is called after `cors()`, because it then runs inside the hooks before it. Without `onNoRoute`, a 404 has no CORS headers, and the browser reports it as a failed request and not as a 404.
- **`Vary: Origin`** is added whenever the response depends on the origin, which is always the case unless `origin` is `"*"`. With `"*"`, every response has `Access-Control-Allow-Origin: *`, even the response to a request without an `Origin` header, so a cache can serve its copy to anyone.
