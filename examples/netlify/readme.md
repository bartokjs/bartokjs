# Bartok on Netlify

A small API that runs as a Netlify function: a link shortener that only reads its links, so there's nothing to set up.

```sh
pnpm install
npx netlify-cli dev
```

`netlify dev` serves the site on port 8888.

```sh
curl localhost:8888/
curl localhost:8888/links
curl -i localhost:8888/docs
```

| Route         | What it does                                                       |
| ------------- | ------------------------------------------------------------------ |
| `GET /`       | Returns a line of text with the name of the adapter.               |
| `GET /links`  | Lists the links as JSON.                                           |
| `GET /{slug}` | Redirects to the link's URL, or returns a 404 for an unknown slug. |

- `src/app.ts` is the app, and `src/links.ts` has its links.
- `netlify/functions/app.ts` is the function. `createFetchHandler()` makes it from the app, with the client's address from Netlify's context. Its `config` gives it every path that isn't a file.
- `netlify.toml` names the folder of the site's files, `public`, and the folder of the functions.

## Deploy

```sh
npx netlify-cli deploy --prod
```

`netlify deploy` asks you to log in and to create or choose a site the first time. Netlify bundles the function when it deploys.

[Netlify](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/docs/netlify.md) explains edge functions, files, uploads, and what Netlify does to requests and responses. One of those matters for a deployed function: Netlify takes a request's scheme from the client's `X-Forwarded-Proto` header, and the page shows the option that fixes it.

`pnpm test` type-checks the app.
