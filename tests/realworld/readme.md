# RealWorld

The API of the [RealWorld](https://github.com/realworld-apps/realworld) demo app (Conduit) written on Bartok, with tests that call it over HTTP. It shows that the pieces of the framework work together in a real app, and it is the app that the route engines are measured with.

All 19 routes of the API are there, and the API tests pass.

The same API is here three times more, each written the way its framework is meant to be used: on [Fastify](https://fastify.dev) in `fastify/`, on [Hono](https://hono.dev) in `hono/`, and on [Elysia](https://elysiajs.com) in `elysia/`. They use the same store and pass the same tests, so that the four can be read side by side and measured under the same load.

See [Benchmark results](results.md) for how the four compare on Node and on Bun.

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
- `api-test/`: the tests. Each file starts a server of its own on a free port and has a store of its own. They run eight times, as eight Vitest projects: against the app on Bartok, the one on Fastify, the one on Hono and the one on Elysia, and against the four variants of those that the load is also run against (`bartok-uws`, `fastify-plain-json`, `hono-fast-jwt` and `elysia-fast-jwt`, see below), so that a variant that answers wrongly is not measured as if it did not. An `IMPL` that is none of the names is an error. One test expects another answer of the app on Elysia than of the others (`VALIDATES_FIRST` in `api-test/helpers.ts`): see the table below. They check which fields a request got wrong, not what the messages say, since those are the validation library's.

## On Bun

```sh
pnpm build
pnpm --filter @bartokjs/tests-realworld run on-bun
```

This runs Vitest itself on Bun (`bun` has to be on the `PATH`), and the same API tests against the app on Bartok behind the adapter for Bun's own server, against the app on Hono on Bun's own server, and against the app on Elysia there, with its own tokens and with those of `fast-jwt`. The tests reach into the store, so the server has to be in their process; that is why they are not run from Node with a server on Bun beside them. Vitest's default pool of workers does not end on Bun, so the script asks for threads.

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

## The app on Elysia

- `elysia/app.ts`: the app, from a store and a secret. It puts the modules together under `/api` and says what applies to all of them: how large a body may be, and what errors look like (`error`, `onError`). On Bun it is for Bun's own server, and anywhere else it has Elysia's adapter for Node, `@elysia/node`.
- `elysia/users.ts`, `elysia/profiles.ts`, `elysia/articles.ts`, `elysia/comments.ts`: the modules, each a function that makes a plugin (an `Elysia` of its own) of the store and the guards. The store is not in the context: Elysia's pages say to put there only what depends on the request.
- `elysia/auth.ts`: tokens with `@elysia/jwt`, and the two macros that tell who is asking; a route has `auth: true` or `optionalAuth: true` among its options. `elysia/load.ts`: the macros that load the article or the profile of a route, the counterpart of `src/load.ts`. `ownArticle` is made of `auth` and `article`.
- `elysia/schemas.ts`: schemas for what requests have to look like, written with Elysia's `t`, which is TypeBox. `elysia/errors.ts`: the envelope of an error, and the 404 without a body.

Three things are as they are because of Elysia, and are in the table below where they show:

- **A guard runs after the request is checked against its schemas.** A guard is a macro's `resolve`, which Elysia's pages recommend for this, and a macro has no hook that runs before the check and can answer.
- **Elysia has no limit for a body.** On Bun the app gives the limit to Bun's server (`serve.maxRequestBodySize`). Node's server has none, so there a hook looks at the length that a request says it has.
- **The id of a comment is a string of digits in the route's schema**, and the handler makes a number of it. With a number there (`t.Integer()`, `t.Number()`), Elysia 1.4.32 answers a 500 on Bun: [elysiajs/elysia#2045](https://github.com/elysiajs/elysia/issues/2045).

## Where the four answer differently

Outside what the tests check, with one exception: of the row on a body that does not fit, a test has the article that is not there and the one that is somebody else's.

|                                                                                                      | Bartok            | Fastify                     | Hono                | Elysia                          |
| ---------------------------------------------------------------------------------------------------- | ----------------- | --------------------------- | ------------------- | ------------------------------- |
| A known path with another method                                                                     | 405, with `allow` | 404                         | 404                 | 404                             |
| A slash at the end of a path                                                                         | answered          | 404                         | 404                 | answered                        |
| A JSON body sent as `text/plain`                                                                     | 415               | 422: it is read as a string | 422: it is not read | 422: it is read as a string     |
| A JSON body without a content type                                                                   | 415               | 415                         | 422: it is not read | 422: it is not read             |
| A `POST` without a body                                                                              | 415               | 422                         | 422                 | 422                             |
| A body that does not fit, without a token, or for an article that is not there or is somebody else's | 401, 404, 403     | 401, 404, 403               | 401, 404, 403       | 422                             |
| A body over a megabyte that is sent in chunks, without its length                                    | 413               | 413                         | 413                 | 413 on Bun; on Node it is taken |

All four answer a body that is not JSON with 400, one that says it is over a megabyte with 413, and a `HEAD` for a `GET` route with the headers of the `GET`.

## Under load

`load/` runs the API under traffic that looks like the real thing, with [Vegeta](https://github.com/tsenart/vegeta), which has to be on the `PATH`:

```sh
pnpm build
node load/run.ts            # --requests 200000 --warm 20000 --rounds 3 --workers 64
node load/run.ts --only bartok-plain,fastify,fastify-plain-json
```

It starts a server with a filled store for the app on Bartok with each of its two route engines, for the app on Fastify, for the app on Hono and for the app on Elysia, in turn. Every server is started with `NODE_ENV=production`, as one that is deployed is: Elysia looks at it, and so does Bun's server. It says how many requests a second each answers and how much CPU time a request takes, as medians and for every round, and which statuses each answered with.

Every server is given the same requests, and the same number of them, as fast as it takes them. The load has writes in it, so a run for a fixed time would give a faster server more requests, a larger store to answer from, and with that a lower number than it earned. Since the requests are the same, the answers have to be: the run fails when a server answers with a 5xx, when the load tool could not reach it, or when its count of a status is more than half a percent of the requests away from the first server's. (The apps on Bartok and on Elysia take a path with a slash at its end, and the one on Bartok says 405 where the others say 404; that is 0.4% of the load.) The servers take turns in another order in each round. `fastify-plain-json` is the app on Fastify without its response schemas, so that it writes JSON with `JSON.stringify` like the app on Bartok; it runs only when asked for.

Four more run only when asked for, on Bun: `bartok-bun` is the app on Bartok behind the adapter for Bun's own server, `bartok-node-on-bun` is the same app behind the Node adapter, so that the two adapters can be told apart from the two runtimes, `hono-bun` is the app on Hono on Bun's own server, and `elysia-bun` is the app on Elysia there. `fastify-bun` and `fastify-bun-plain-json` are the app on Fastify on Bun, with and without its response schemas: Fastify has no server of Bun's own, so it runs on Bun's `node:http` there. `hono-fast-jwt` and `hono-bun-fast-jwt` are the app on Hono with its tokens made and checked by `fast-jwt`, as the apps on Bartok and on Fastify do it, in place of Hono's own helpers, which use Web Crypto and cost several times as much. `elysia-fast-jwt` and `elysia-bun-fast-jwt` are the same for the app on Elysia, in place of `@elysia/jwt`, which goes through Web Crypto too. They run only when asked for as well. So does `bartok-uws`, the app on Bartok on [uWebSockets.js](https://github.com/uNetworking/uWebSockets.js) with `@bartokjs/uwebsockets`, which runs on Node alone.

And four on Deno, which has to be on the `PATH`: `bartok-deno` is the app on Bartok behind the adapter for Deno's own server, `bartok-node-on-deno` is the same app behind the Node adapter, `hono-deno` is the app on Hono on Deno's own server, and `hono-deno-fast-jwt` is that with the tokens of `fast-jwt`. The apps on Fastify and on Elysia are not run there. Neither are the API tests: on Deno, what says that the servers answer alike is the load itself, status by status.

- `load/server.ts`, `load/server-fastify.ts`, `load/server-hono.ts`, `load/server-elysia.ts`: the four servers, with the same store, the same secret and the same stand-ins for the pages.
- `load/servers.ts`: the list of servers and how one is started, for the two runners.
- `load/variants.ts`: what makes the three variants, for the servers of the load and for the API tests.

### On a GitHub runner

```sh
gh workflow run bench.yml
gh workflow run bench.yml -f rounds=3 -f only=bartok-plain,fastify
```

The workflow `bench.yml` runs `load/run.ts` on one of GitHub's hosted runners and writes the report to the run's summary. It's started by hand only. Its defaults are five rounds of the servers on Node, with `fastify-plain-json`, `hono-fast-jwt`, and `elysia-fast-jwt`. After the load, it measures the memory of the same servers with `load/memory.ts` (`-f memory_rate=0` leaves that out), and the startup time of each framework on Node and on Bun with `measure/cold-start.ts` (`-f starts=0` leaves that out).

A runner has four virtual CPUs, which the server and Vegeta share, and its processor model changes from run to run. Requests a second from two runs can't be compared. Compare the servers within one run, and start several runs to see how far the ratios between them move. See [Benchmark results](results.md) for six runs of 2026-12-31.

### Memory

```sh
node load/memory.ts         # --time 20 --rate 10000 --rounds 3 --workers 64
```

This one sends the load at a fixed rate that every server keeps up with, so that all of them do the same work, and says for each: resident memory when it has started and at its peak, the heap in use before and after the load (after a collection, so a leak would show), how much is allocated for a request, and how long garbage is collected for one. The servers report these themselves when asked with a signal (`load/memory-report.ts`).

Resident memory includes what filling the store and writing the targets leave behind when a server starts, which is the same for every server. Compare the servers with each other; the numbers are not what an app needs.

It takes the servers on Bun too (`--only bartok-plain,bartok-bun,bartok-node-on-bun`). For those, what is allocated for a request and how long garbage is collected are left empty: Bun does not report them. The numbers of the heap are each engine's own, so between Node and Bun it is resident memory that compares. It takes the servers on Deno as well, which says how much is allocated but not how often garbage is collected or for how long.

- `load/routes.ts`: the routes with how often each is asked for. The pages of the app are in the load too, served by stand-ins, so that the router has to tell them apart.
- `load/traffic.ts`: the generator. Routes are picked by weight, articles and users by popularity (a few get most of the requests), and about one request in twenty is junk: probes of scanners, misspelt paths, wrong methods.
- `load/seed.ts`: fills the store with the users and articles that the generator asks for.
- `load/targets.ts`: turns the generator's requests into targets for Vegeta, with tokens. A request that deletes an article or gives it a new title goes to an unpopular one: the generator picks every article by popularity, and against a real store the popular ones would soon be gone.

## Before the first request

`measure/` has two measurements of what an app costs before it answers anything.

```sh
pnpm build
node measure/cold-start.ts  # --runs 20 --only none,hello-bartok,hono-bun
node measure/check-time.ts  # --rounds 5
node measure/check-growth.ts  # --sizes 100,250,500 --rounds 3 --only bartok,hono
```

`cold-start.ts` says how long a server takes from the start of its process: until it listens, then for a first GET, then for a first POST with a JSON body. For each framework there are two programs in `measure/cold/`: two routes, which is what the framework itself costs, and the RealWorld API on an empty store, which is what an app costs with the libraries that it uses. `none` is the runtime's own server with no framework, the floor under all of them. Each is started from its sources on Node, on Bun and on Deno (`bun` and `deno` have to be on the `PATH`), where its framework runs there, and on Node once more as one minified file that [Rolldown](https://rolldown.rs) made of it, as it would be deployed to a function; for those it says how large the file is. The files are in the system's cache by then: it is a process that starts, not a machine.

What an app costs here is mostly its libraries. The apps on Bartok and on Fastify make their tokens with `fast-jwt`, which takes longer to load than Hono's own helpers for them, and more so on Bun and on Deno; the apps on Bartok and on Hono check their requests with Zod, and those on Fastify and on Elysia with TypeBox.

`check-time.ts` says how long the type checker takes for each app alone, with the compiler options of this package, a process for each run, and how many types it made and instantiated on the way, which do not depend on the machine. An app is checked twice: by itself, and with a client that calls three of its routes and reads what they answer (`measure/check/`), where its framework has a client that is typed from the app. The checker works out a type when something asks for it, so an app alone can cost little where its routes are in a type that nothing has read yet. "The store alone" is what the four apps share, with the types of Node.

`check-growth.ts` says how that time grows with the number of routes, which the RealWorld API, with its 19, cannot. It generates the same routes for each framework, written as its app here is (modules of 25 routes, put together under a prefix each; every other route with a body that is checked against a schema; three answers for each route), at 100, 250 and 500 routes, and checks each app alone and with a client that calls every route once. Bartok's client is there twice: made from the app's type, and from a table of its routes that was given a name (`interface Api extends RouteTable<typeof app> {}`), which is what its documentation says to do for an app with many routes. What it generates is in `measure/growth.local/` while it runs, and stays there with `--keep`.
