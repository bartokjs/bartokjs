# Speed benchmarks

Compares Bartok with other HTTP frameworks on three workloads: a plain text response (Ping), a route parameter with a query string (Query), and a JSON body echoed back (Body). Each framework has one file in `src/` that serves the same three routes on port 3000.

The runner starts each server in turn, checks that it answers correctly, and loads it with [bombardier](https://github.com/codesenberg/bombardier) over 500 connections. `bombardier` must be on the `PATH`, and so must `bun` and `deno` for their runs.

```sh
pnpm build                # the Bartok case imports the built package
pnpm --filter @bartokjs/tests-speed bench
```

"Bartok (unsafe)" is Bartok without its JSON parser: the route reads a body of any size and parses it as it comes. It shows what the parser's care costs. Five of the nine other servers here do the same with a body (the bare server, srvx, Elysia, h3 and Hono echo one of 2 MiB), and four have a limit as Bartok's parser has (Express, Fastify and Koa answer it with a 413, Polka with a 500): the Body column compares Bartok with the first five through its unsafe entry, and with the other four through the plain one.

"uWebSockets" is in the list of runtimes though it is none: [uWebSockets.js](https://github.com/uNetworking/uWebSockets.js) is a server for Node that is not Node's own, and what runs on it is compared with what runs beside it. Its rows are the library by itself, with its own router, and Bartok on it through `@bartokjs/uwebsockets` (`--runtime uWebSockets`).

Polka's lead on Node is not its router: it hands every request to its handler one turn of the event loop later (`setImmediate`). A bare server that does the same gains 11 to 15% at 64 and at 500 connections, and loses 9% with one connection; the likely reason is that Node then reads all the requests that wait before it runs their handlers. So Polka is ahead of the bare server here, which does less.

A full run takes close to an hour. For a partial run, pass filters:

```sh
pnpm --filter @bartokjs/tests-speed bench --runtime Node --entry Bartok --entry Fastify --time 10
```

- `--runtime` and `--entry` may be repeated.
- `--time` and `--warmup` are in seconds for each workload (defaults: 30 and 5).
- `--rounds 5` runs every server five times, taking turns and starting each round with another server, and reports the median of the rounds. The report gains a table of the spread between rounds. **A difference of a few percent is decided this way and no other:** one round says nothing about it, and neither do rounds whose ranges overlap. For such a question, run the two servers alone, with enough rounds that the ranges come apart or plainly do not.
- `--also "Name=/path/to/server.ts"` adds a server that is not in the list, for comparing a local variant.

Besides requests per second, the report gives the server's CPU time for each request, read from the process around each load run. A server that answers with anything but a 2xx under load, or drops requests, is reported as failed.

Results are printed and written to `results.local.md`, which is not committed. `--out other.local.md` writes them somewhere else, so that a partial run does not take the place of the last whole one.
