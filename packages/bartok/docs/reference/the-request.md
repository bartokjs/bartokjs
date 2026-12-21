# The request

`ctx.request` is not a Fetch `Request`. It is what the platform has, behind one interface, so that nothing is made that a route does not ask for:

- `method`, `path` (in its canonical form, without the query), `queryString` (with its `?`, or empty), `headers` (`get`, `has` and the iterators of a `Headers`), `scheme`, `rawHost`, `remoteAddress`. The last three are those of the connection, and headers that are forwarded are not believed, until the server is told that it stands [behind a proxy](a-server.md#behind-a-proxy).
- **The body can be read once**, with a limit that has to be said: `text(maxSize)`, `bytes(maxSize)`, or `stream`, an async iterable of the bytes. A limit of `0` is none. Most routes leave this to a parser: `parseJson()`, `parseFormData()`.
- `aborted` and `abortSignal` say whether the client has gone away. `waitUntil(promise)` keeps the server from closing before a piece of work is done that the response does not wait for. It is called while the request is being answered (in a handler or a hook, or by a body while it is sent) or while a promise that it was given before is pending: what calls it later is not kept alive by every platform, and is [thrown at on Fastly](adapters.md#fastly-compute).
- `toURL()` gives a `URL`, and `toWebRequest()` a Fetch `Request`, for a library that wants one. A whole handler that wants one is [mounted](mounting-a-fetch-handler.md).
- `adapter` has what only the platform has. See [Adapters](adapters.md).
