# An API reference page with Scalar or Swagger UI

FastAPI serves Swagger UI at `/docs`, Elysia's OpenAPI plugin serves Scalar, and Fastify has `@fastify/swagger-ui`. Each of them serves a small HTML page that loads a viewer and gives it the URL of the OpenAPI document. Bartok has no plugin for this, because you can write that page yourself in a few lines: [`@bartokjs/openapi`](https://github.com/bartokjs/bartokjs/tree/main/packages/openapi) serves the document, and the viewer loads from a CDN.

## Scalar

[Scalar](https://github.com/scalar/scalar) shows the document as a reference with a sidebar, a search, code samples, and a client that sends requests to your API:

```ts
import { bartok, empty, html, json, schema } from "bartokjs";
import { describe, openapi } from "@bartokjs/openapi";
import { z } from "zod";
import { findLink } from "./links.ts";

const Link = z.object({ slug: z.string(), url: z.url() }).meta({ id: "Link" });

const reference = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Links API</title>
  </head>
  <body>
    <div id="app"></div>
    <script type="module">
      import { createApiReference } from "https://cdn.jsdelivr.net/npm/@scalar/api-reference@1.89.0/esm.js";

      createApiReference("#app", { url: "/openapi.json" });
    </script>
  </body>
</html>`;

const app = bartok()
  .use(openapi({ info: { title: "Links", version: "1.0.0" } }))
  .get("/docs", describe({ hidden: true }), () => html(reference))
  .get(
    "/links/{slug}",
    describe({ summary: "Find a link", tags: ["links"] }),
    schema({ response: { 200: Link, 404: true } }),
    async (ctx) => {
      const link = await findLink(ctx.params.slug);
      if (!link) return empty({ status: 404 });
      return json({ slug: link.slug, url: link.url });
    },
  );
```

`GET /docs` shows the reference. Three details of the example matter:

- **The page reads the document from `/openapi.json`**, which is where `openapi()` serves it by default. If you give `openapi()` another `path`, or use it under a prefix, write that URL in the page.
- **`describe({ hidden: true })` leaves the page's own route out of the document.**
- **The script's URL has a version.** Without a version, the CDN serves Scalar's latest release, and your page changes whenever Scalar publishes one.

## Swagger UI

[Swagger UI](https://github.com/swagger-api/swagger-ui) is the viewer that most people have seen before. It needs a stylesheet and a script, and the route stays the same:

```ts
const reference = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Links API</title>
    <link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5/swagger-ui.css" />
  </head>
  <body>
    <div id="app"></div>
    <script src="https://unpkg.com/swagger-ui-dist@5/swagger-ui-bundle.js" crossorigin></script>
    <script>
      SwaggerUIBundle({ url: "/openapi.json", dom_id: "#app" });
    </script>
  </body>
</html>`;
```

## Who can open the page

The page's route takes a guard like any other route: `.get("/docs", staffOnly, describe({ hidden: true }), …)`. To protect the document's route as well, pass the guard to `openapi()`: `openapi({ info, use: staffOnly })`. The guard then runs for the document's route only. A guard that you `use()` before `openapi()` runs for the document's route and for every route after it.

If your app sends a `Content-Security-Policy` header, allow the CDN and the page's inline script in `script-src`. Scalar also needs `'unsafe-inline'` in `style-src`.
