# Bartok on Vercel

A small API that runs as a Vercel function: a link shortener that only reads its links, so there's nothing to set up.

```sh
pnpm install
npx vercel dev
```

`vercel dev` asks you to log in and to link the folder to a project the first time. Then it serves the app on port 3000.

```sh
curl localhost:3000/
curl localhost:3000/links
curl -i localhost:3000/docs
```

| Route         | What it does                                                       |
| ------------- | ------------------------------------------------------------------ |
| `GET /`       | Returns a line of text with the name of the adapter.               |
| `GET /links`  | Lists the links as JSON.                                           |
| `GET /{slug}` | Redirects to the link's URL, or returns a 404 for an unknown slug. |

- `src/app.ts` is the app, and `src/links.ts` has its links.
- `api/index.ts` is the function. `createFetchHandler()` makes its `fetch` method from the app, with the client's address and `waitUntil` from `@vercel/functions`.
- `vercel.json` rewrites every path to the function. Vercel serves the files in `public` itself, before the rewrite.
- `tsconfig.json` has `rewriteRelativeImportExtensions`. Vercel compiles each TypeScript file by itself, and without the option the function can't find `src/app.ts` after the build.

## Deploy

```sh
npx vercel deploy --prod
```

Deploy to production to try the app from outside. Vercel puts other deployments behind its own login, unless the project's settings say otherwise.

[Vercel](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/docs/vercel.md) explains files, uploads, and what Vercel does to requests and responses.

`pnpm test` type-checks the app.
