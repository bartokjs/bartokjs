# Tokens

A client that isn't a browser identifies itself with a token in a header. Bartok has no helper for it: A [guard](hooks.md#guards) verifies the token and puts the client in the context.

```ts
import { bartok, chain, fail, json } from "bartokjs";

/** After it, `ctx.client` is the client of the token. */
const withToken = chain().derive("client", async (ctx) => {
  const said = ctx.request.headers.get("authorization") ?? "";
  const token = /^Bearer +([^ ]+)$/i.exec(said)?.[1];
  const client = token && (await db.clientByTokenHash(await sha256(token)));

  return (
    client ||
    fail(ctx, "unauthorized", 401, undefined, {
      "www-authenticate": "Bearer",
    })
  );
});

const api = bartok()
  .use(withToken)
  .get("/notes", (ctx) => json(db.notesOf(ctx.client.id)));
```

- **Store the hash, not the token.** The database has `sha256(token)`, and the token is looked up by its hash. A leaked copy of the table then doesn't give anyone a token. And no two values are compared byte by byte, so there's nothing for a timing attack to measure. A fast hash is the right choice for a long, random token (32 bytes from `crypto.getRandomValues()`), unlike for a password.

  ```ts
  async function sha256(text: string): Promise<string> {
    const bytes = new TextEncoder().encode(text);
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return btoa(String.fromCharCode(...new Uint8Array(digest)));
  }
  ```

- **The 401 tells the client how to authenticate**, with `WWW-Authenticate: Bearer`. If your [error map](errors.md) has an entry for `unauthorized`, that entry's response is sent instead, and the entry has to set the header itself.
- **An API key in its own header** uses the same guard, which reads `x-api-key` and has no scheme to parse.
- **To check what a token is allowed to do**, add a second guard after this one, which responds with a 403: `fail(ctx, "forbidden", 403)` when `ctx.client.scopes` doesn't have what the routes require.
- **Put the guard before the cache and the rate limiter.** Then [a rate limit](rate-limit.md) can count by client: `rateLimit<BaseContext & { client: Client }>({ …, key: (ctx) => ctx.client.id })`.
- **A JWT is verified, not looked up.** With [jose](https://github.com/panva/jose):

  ```ts
  import { createRemoteJWKSet, jwtVerify } from "jose";

  const keys = createRemoteJWKSet(
    new URL("https://issuer.example/.well-known/jwks.json"),
  );

  const withJwt = chain().derive("claims", async (ctx) => {
    const said = ctx.request.headers.get("authorization") ?? "";
    const token = /^Bearer +([^ ]+)$/i.exec(said)?.[1];
    if (token) {
      try {
        const { payload } = await jwtVerify(token, keys, {
          issuer: "https://issuer.example",
          audience: "notes",
        });
        return payload;
      } catch {
        // Not ours, or no longer good.
      }
    }

    return fail(ctx, "unauthorized", 401, undefined, {
      "www-authenticate": "Bearer",
    });
  });
  ```

- **Always specify the issuer and the audience.** Otherwise, a token that was issued for another service is accepted.
- **[The typed client](the-typed-client.md) sends the token** with its `headers` option, and [a test](testing.md) provides a fake client with `decorate("client", …)`.
- **Issuing tokens and signing users in is a job for a library.** [Mounting a Fetch handler](mounting-a-fetch-handler.md) shows how to mount Better Auth.
