# Notes on Bartok

A small API for notes. It has an app that's used by another app, hooks that put a database and a user in the context, bodies and queries that a schema validates, and a response for every error in one place. The notes are kept in memory, so there's nothing to set up.

```sh
pnpm install
pnpm start
```

It listens on port 3000, or on the `PORT` of the environment. `pnpm start` runs it on Node, and `pnpm dev` does the same and restarts it when a file changes. The same files run on Bun with `pnpm start:bun` and on Deno with `pnpm start:deno`: `serve()` from `bartokjs/serve` uses the server of the runtime that it runs on. There are two users, `alice` and `bob`, and their tokens are `alice-token` and `bob-token`:

```sh
curl localhost:3000/notes \
  -H 'authorization: Bearer alice-token' -H 'content-type: application/json' \
  -d '{"title":"Milk","body":"Two liters"}'

curl localhost:3000/notes
curl localhost:3000/notes/1
curl -X DELETE localhost:3000/notes/1 -H 'authorization: Bearer bob-token'
```

The last one is answered with a 403, since the note is Alice's.

| Route                | What it does                                                             |
| -------------------- | ------------------------------------------------------------------------ |
| `GET /notes`         | Lists the notes, the newest first. Takes `limit` (1 to 50) and `offset`. |
| `GET /notes/{id}`    | Returns a note.                                                          |
| `POST /notes`        | Creates a note from a `title` and a `body`. Only for a user.             |
| `DELETE /notes/{id}` | Deletes a note. Only for the user who wrote it.                          |
| `GET /health`        | Returns `{"ok":true}`.                                                   |

- `src/app.ts` is the app. It has a request log that's written as a `wrap` hook, the errors, what's answered when no route matches (`onNoRoute`), the database in the context (`decorate`), and the notes under `/notes`.
- `src/notes.ts` is the notes, an app of its own that requires a database in the context: `bartok<BaseContext & { db: Db }>()`. The routes after `.use(loggedIn)` are only for a user, and `ctx.user` is never `null` in them.
- `src/auth.ts` has the two chains that do that. `session` derives `ctx.user` from the `Authorization` header, and `loggedIn` refines it, answering with a 401 when there's no user. [Context and types](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/docs/guide/context-and-types.md) explains both.
- `src/errors.ts` has every error of the API. The app's own errors are functions that return a response (`noteNotFound(id)`), and the handlers call them. Bartok's parsers can't call those functions, so they fail with an error by name, and the `errorMap()` defines the response for each name, in the same shape. [Errors](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/docs/guide/errors.md) explains how the two work together.
- `src/db.ts` is the store in memory that stands in for a database.
- `src/server.ts` starts the server, with [the compiled route matcher](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/docs/recipes/a-faster-route-matcher.md).

`pnpm test` type-checks it.
