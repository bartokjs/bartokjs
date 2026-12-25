# The request

`ctx.request` isn't a Fetch `Request`. It's one interface over the platform's own request, so nothing is created that a route doesn't use:

- `method`, `path` (in its canonical form, without the query), `queryString` (with its `?`, or empty), `headers` (the `get`, `has`, and iterator methods of a `Headers`), `scheme`, `rawHost`, and `remoteAddress`. The last three come from the connection. Forwarded headers aren't trusted until you tell the server that it's [behind a proxy](serve.md#behind-a-proxy).
- **The body can be read once**, and you have to give a size limit: `text(maxSize)`, `bytes(maxSize)`, or `stream`, an async iterable of the bytes. A limit of `0` means no limit. If the client disconnects before the whole body has arrived, the read throws a `RequestAbortedError`. Most routes leave reading the body to a parser, like `parseJson()` or `parseFormData()`.
- `aborted` and `abortSignal` tell you whether the client has disconnected. The signal is aborted with an `AbortError`, and it's `undefined` on a platform that doesn't report disconnects. See [Errors](errors.md#when-the-client-disconnects) for what happens to a request whose client disconnects.
- `waitUntil(promise)` keeps the server from closing before a piece of work is done that the response doesn't wait for. Call it while the request is being handled (in a handler or a hook, or from a body while it's being sent), or while a promise that it was given earlier is still pending. Not every platform keeps the code alive that calls it later, and such a call [throws on Fastly](adapters.md#fastly-compute).
- `toURL()` returns a `URL`, and `toWebRequest()` returns a Fetch `Request`, for a library that needs one. A whole handler that needs a Fetch `Request` is [mounted](mounting-a-fetch-handler.md).
- `adapter` has the platform-specific features. See [Adapters](adapters.md).
