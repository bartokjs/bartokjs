# RealWorld

The API of the [RealWorld](https://github.com/realworld-apps/realworld) demo app (Conduit) written on Bartok, with tests that call it over HTTP. It shows that the pieces of the framework work together in a real app, and it is the app that the route engines are measured with.

All 19 routes of the API are there, and the API tests pass.

```sh
pnpm build                                   # the app imports the built package
pnpm --filter @bartokjs/tests-realworld test
```

- `src/app.ts`: the API, as an app that gets its store and its secret through the context. It puts the modules together and says what applies to all of them.
- `src/users.ts`, `src/profiles.ts`, `src/articles.ts`, `src/comments.ts`: the modules, each an app with a chain of its own.
- `src/auth.ts`: who is asking, from the token. `src/errors.ts`: what errors look like. `src/schemas.ts`: what requests have to look like.
- `src/conduit.ts`: the store, in memory. It knows nothing about HTTP.
- `src/serialize.ts`, `src/types.ts`: the shapes the API sends.
- `src/server.ts`: a Node server for the API on a store.
- `api-test/`: the tests. Each file starts a server of its own on a free port and has a store of its own.

## Under load

`load/` runs the API under traffic that looks like the real thing, with [Vegeta](https://github.com/tsenart/vegeta), which has to be on the `PATH`:

```sh
pnpm build
node load/run.ts            # --time 10 --rounds 3 --workers 64
```

It starts a server with a filled store for each of the two route engines in turn, and says how many requests a second it answers and how much CPU time a request takes.

- `load/routes.ts`: the routes with how often each is asked for. The pages of the app are in the load too, served by stand-ins, so that the router has to tell them apart.
- `load/traffic.ts`: the generator. Routes are picked by weight, articles and users by popularity (a few get most of the requests), and about one request in twenty is junk: probes of scanners, misspelt paths, wrong methods.
- `load/seed.ts`: fills the store with the users and articles that the generator asks for.
- `load/targets.ts`: turns the generator's requests into targets for Vegeta, with tokens. A request that deletes an article or gives it a new title goes to an unpopular one: the generator picks every article by popularity, and against a real store the popular ones would soon be gone.
