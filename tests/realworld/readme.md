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
