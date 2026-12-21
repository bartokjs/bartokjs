# CORS

`cors()` lets scripts of other origins use the routes that come after it. What it says for all routes, `corsOptions()` changes for one.

```ts
import { bartok, cors, corsOptions, text } from "bartokjs";

const app = bartok()
  .use(cors({ origin: "https://app.example.com", credentials: true }))
  .use(authentication)
  .get("/notes", listNotes)
  .post("/notes", corsOptions({ maxAge: 600 }), addNote)
  .get("/feed", corsOptions({ origin: "*", credentials: false }), feed)
  .get("/internal", corsOptions(false), internal)
  .onNoRoute();
```

- **Preflights are answered for each path, with what its routes allow.** When the handler is made, a route for `OPTIONS` is added for every path that has routes after `cors()`. It answers a preflight with the options of the route that the request which it asks about would go to, and names that method and the others of that route's path whose options are the same: a browser keeps the answer for every method that it names, so a method that is shared with other origins, or with other headers, is not among them. So a preflight for `POST /notes` above allows `POST` and may be kept for 600 seconds, and one for `GET` allows `GET, HEAD`. A preflight for a path without routes gets a 404, and one for a method that the path does not have is not allowed. Where two patterns have the same path (`POST /files/upload` and `GET /files{+rest}`), a preflight for `GET /files/upload` is answered by the options of the second, as the request is.
- **A preflight does not run the hooks that come after `cors()`.** The browser sends it without credentials, so it must not reach `authentication` above. Use `cors()` before what a preflight should not run.
- **A path that answers `OPTIONS` itself still does, for what is not a preflight.** Where a path has a route for `OPTIONS`, preflights are answered in front of it, and every other `OPTIONS` request goes to the route. The same holds for a path with a route for every method (`all`): for such a route a preflight for any method is allowed, or, when the route says its methods (`corsOptions({ methods: ["GET", "POST"] })`), for those. `methods` is for such a route alone: a route for one method has that method, and the handler is not made (a `TypeError`) when one is given `methods`, by itself, by `cors()` or by a group. With `corsOptions(false)` on such a route, preflights are left to it as well. So are they to a route for `OPTIONS` that is written before `cors()`: it is no route of `cors()`, and it takes the preflights of the routes that come after `cors()` with the same path. Write it after.
- **Options.** `origin`: `"*"` (the default), one origin, a list, or a function that is given the origin and the context and says whether it may; it can return a promise. `credentials`, which needs the origins to be named: with `"*"` it is an error when the app is written or the handler is made. `allowHeaders`: without it a preflight is allowed the headers it asks for, and with an empty list none. `exposeHeaders`, `maxAge` in whole seconds (anything else is an error, as a browser would not read it), `privateNetworkAccess`. A response that has `Vary: Origin` already is not given it twice.
- **`corsOptions()`** changes what it is given and leaves the rest. It is a chain like any other: given to one route, or used in a group or an app for the routes after it. `corsOptions(false)` turns sharing off for a route: its responses get no headers, preflights are not allowed its method, and a path that has only such routes gets no route for `OPTIONS`.
- **Errors get the headers.** So does what no route answers, when `onNoRoute` is given after `cors()`: it runs inside the hooks before it. Without it a 404 has no headers, and the browser reports it as a failed request and not as a 404.
- **`Vary: Origin`** is added whenever the answer depends on the origin, which is always unless `origin` is `"*"`. With `"*"` every response has `Access-Control-Allow-Origin: *`, also to a request without an `Origin`, so a cache can give its copy to anyone.
