# RealWorld

The API of the [RealWorld](https://github.com/realworld-apps/realworld) demo app (Conduit) written on Bartok, with tests that call it over HTTP. It shows that the pieces of the framework work together in a real app, and it is the app that the route engines are measured with.

All 19 routes of the API are there, and the API tests pass.

The same API is here twice more: written on [Fastify](https://fastify.dev) the way Fastify is meant to be used, in `fastify/`, and on [Hono](https://hono.dev) the way Hono is meant to be used, in `hono/`. They use the same store and pass the same tests, so that the three can be read side by side and measured under the same load.

```sh
pnpm build                                   # the app imports the built package
pnpm --filter @bartokjs/tests-realworld test
```

- `src/app.ts`: the API, as an app that gets its store and its secret through the context. It puts the modules together and says what applies to all of them.
- `src/users.ts`, `src/profiles.ts`, `src/articles.ts`, `src/comments.ts`: the modules, each an app with a chain of its own.
- `src/load.ts`: chains for the routes that change something about one article or one profile. They put the row in the context or answer 404 (and 403 for somebody else's article), so the routes do not repeat that. A route that only shows one asks the store for the joined view itself.
- `src/auth.ts`: who is asking, from the token. `src/errors.ts`: what errors look like. `src/schemas.ts`: what requests have to look like.
- `src/conduit.ts`: the store, shaped like a database behind a thin layer of queries. What the apps see of it is an interface whose methods are all asynchronous, as those of a real store are, and whose queries join: an article comes with its author and its favourites, as the one who asks sees them, in one call. Behind the interface is a store that keeps everything in memory. It knows nothing about HTTP.
- `src/serialize.ts`, `src/types.ts`: the shapes the API sends.
- `src/server.ts`: the handler of the API on a store, for `serve()` or for an adapter of any platform. The modules say `/users` and `/articles/{slug}`; this is where the API is put under `/api`.
- `api-test/`: the tests. Each file starts a server of its own on a free port and has a store of its own. They run five times, as five Vitest projects: against the app on Bartok, the one on Fastify and the one on Hono, and against the two variants of those that the load is also run against (`fastify-plain-json` and `hono-fast-jwt`, see below), so that a variant that answers wrongly is not measured as if it did not. An `IMPL` that is none of the names is an error. They check which fields a request got wrong, not what the messages say, since those are the validation library's.

## On Bun

```sh
pnpm build
pnpm --filter @bartokjs/tests-realworld run on-bun
```

This runs Vitest itself on Bun (`bun` has to be on the `PATH`), and the same API tests against the app on Bartok behind the adapter for Bun's own server, and against the app on Hono on Bun's own server. The tests reach into the store, so the server has to be in their process; that is why they are not run from Node with a server on Bun beside them. Vitest's default pool of workers does not end on Bun, so the script asks for threads.

## The app on Fastify

- `fastify/app.ts`: the app, from a store and a secret. It registers the plugins below, the routes under `/api`.
- `fastify/users.ts`, `fastify/profiles.ts`, `fastify/articles.ts`, `fastify/comments.ts`: the modules, each a plugin.
- `fastify/auth.ts`: tokens with `@fastify/jwt`, and the two hooks that tell who is asking. `fastify/load.ts`: the hooks that load the article or the profile of a route, the counterpart of `src/load.ts`. `fastify/errors.ts`: the error handler and the not-found handler.
- `fastify/schemas.ts`: TypeBox schemas for what requests have to look like and for what the responses are written from.

## The app on Hono

- `hono/app.ts`: the app, from a store and a secret. It puts the modules together under `/api` and says what applies to all of them: where they find the store and the secret (`c.var`), how large a body may be (`bodyLimit`), and what errors look like (`onError`, `notFound`).
- `hono/users.ts`, `hono/profiles.ts`, `hono/articles.ts`, `hono/comments.ts`: the modules, each an app of its own that is mounted with `route`.
- `hono/auth.ts`: tokens with the helpers of `hono/jwt`, and the two middleware that tell who is asking. Hono's own `jwt` middleware takes `Bearer` alone, and the RealWorld API says `Token`. `hono/load.ts`: the middleware that load the article or the profile of a route, the counterpart of `src/load.ts`.
- `hono/schemas.ts`: zod schemas for what requests have to look like. `hono/validate.ts`: `zValidator` with the API's envelope for what does not fit. `hono/env.ts`: the type of what every handler finds in its context.

## Where the three answer differently

Outside what the tests check:

|                                    | Bartok            | Fastify                     | Hono                |
| ---------------------------------- | ----------------- | --------------------------- | ------------------- |
| A known path with another method   | 405, with `allow` | 404                         | 404                 |
| A slash at the end of a path       | answered          | 404                         | 404                 |
| A JSON body sent as `text/plain`   | 415               | 422: it is read as a string | 422: it is not read |
| A JSON body without a content type | 415               | 415                         | 422: it is not read |
| A `POST` without a body            | 415               | 422                         | 422                 |

All three answer a body that is not JSON with 400, one over a megabyte with 413, and a `HEAD` for a `GET` route with the headers of the `GET`.

## Under load

`load/` runs the API under traffic that looks like the real thing, with [Vegeta](https://github.com/tsenart/vegeta), which has to be on the `PATH`:

```sh
pnpm build
node load/run.ts            # --requests 200000 --warm 20000 --rounds 3 --workers 64
node load/run.ts --only bartok-plain,fastify,fastify-plain-json
```

It starts a server with a filled store for the app on Bartok with each of its two route engines, for the app on Fastify and for the app on Hono, in turn. It says how many requests a second each answers and how much CPU time a request takes, and which statuses each answered with.

Every server is given the same requests, and the same number of them, as fast as it takes them. The load has writes in it, so a run for a fixed time would give a faster server more requests, a larger store to answer from, and with that a lower number than it earned. Since the requests are the same, the answers have to be: the run fails when a server answers with a 5xx, when the load tool could not reach it, or when its count of a status is more than half a percent of the requests away from the first server's. (The app on Bartok takes a path with a slash at its end, and says 405 where the others say 404; that is 0.4% of the load.) The servers take turns in another order in each round. `fastify-plain-json` is the app on Fastify without its response schemas, so that it writes JSON with `JSON.stringify` like the app on Bartok; it runs only when asked for.

Three more run only when asked for, on Bun: `bartok-bun` is the app on Bartok behind the adapter for Bun's own server, `bartok-node-on-bun` is the same app behind the Node adapter, so that the two adapters can be told apart from the two runtimes, and `hono-bun` is the app on Hono on Bun's own server. `hono-fast-jwt` and `hono-bun-fast-jwt` are the app on Hono with its tokens made and checked by `fast-jwt`, as the other two apps do it, in place of Hono's own helpers, which use Web Crypto and cost several times as much; they too run only when asked for.

- `load/server.ts`, `load/server-fastify.ts`, `load/server-hono.ts`: the three servers, with the same store, the same secret and the same stand-ins for the pages.
- `load/servers.ts`: the list of servers and how one is started, for the two runners.
- `load/variants.ts`: what makes the two variants, for the servers of the load and for the API tests.

### Memory

```sh
node load/memory.ts         # --time 20 --rate 10000 --rounds 3 --workers 64
```

This one sends the load at a fixed rate that every server keeps up with, so that all of them do the same work, and says for each: resident memory when it has started and at its peak, the heap in use before and after the load (after a collection, so a leak would show), how much is allocated for a request, and how long garbage is collected for one. The servers report these themselves when asked with a signal (`load/memory-report.ts`).

Resident memory includes what filling the store and writing the targets leave behind when a server starts, which is the same for every server. Compare the servers with each other; the numbers are not what an app needs.

It takes the servers on Bun too (`--only bartok-plain,bartok-bun,bartok-node-on-bun`). For those, what is allocated for a request and how long garbage is collected are left empty: Bun does not report them. The numbers of the heap are each engine's own, so between Node and Bun it is resident memory that compares.

- `load/routes.ts`: the routes with how often each is asked for. The pages of the app are in the load too, served by stand-ins, so that the router has to tell them apart.
- `load/traffic.ts`: the generator. Routes are picked by weight, articles and users by popularity (a few get most of the requests), and about one request in twenty is junk: probes of scanners, misspelt paths, wrong methods.
- `load/seed.ts`: fills the store with the users and articles that the generator asks for.
- `load/targets.ts`: turns the generator's requests into targets for Vegeta, with tokens. A request that deletes an article or gives it a new title goes to an unpopular one: the generator picks every article by popularity, and against a real store the popular ones would soon be gone.
