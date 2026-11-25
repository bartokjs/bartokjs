# RealWorld

The API of the [RealWorld](https://github.com/realworld-apps/realworld) demo app (Conduit) written on Bartok, with tests that call it over HTTP. It shows that the pieces of the framework work together in a real app, and it is the app that the route engines are measured with.

It is being built route by route. `src/app.ts` has the routes that exist so far.

```sh
pnpm build                                   # the app imports the built package
pnpm --filter @bartokjs/tests-realworld test
```

- `src/app.ts`: the API, as an app that gets its store through the context.
- `src/conduit.ts`: the store, in memory. It knows nothing about HTTP.
- `src/serialize.ts`, `src/types.ts`: the shapes the API sends.
- `src/server.ts`: a Node server for the API on a store.
- `api-test/`: the tests. Each file starts a server of its own on a free port.
