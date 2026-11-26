# Speed benchmarks

Compares Bartok with other HTTP frameworks on three workloads: a plain text response (Ping), a route parameter with a query string (Query), and a JSON body echoed back (Body). Each framework has one file in `src/` that serves the same three routes on port 3000.

The runner starts each server in turn, checks that it answers correctly, and loads it with [bombardier](https://github.com/codesenberg/bombardier) over 500 connections. `bombardier` must be on the `PATH`, and so must `bun` and `deno` for their runs.

```sh
pnpm build                # the Bartok case imports the built package
pnpm --filter @bartokjs/tests-speed bench
```

"Bartok (unsafe)" is Bartok without its JSON parser: the route reads a body of any size and parses it as it comes, which is what most of the other servers here do. It shows what the parser's care costs.

A full run takes close to an hour. For a partial run, pass filters:

```sh
pnpm --filter @bartokjs/tests-speed bench --runtime Node --entry Bartok --entry Fastify --time 10
```

- `--runtime` and `--entry` may be repeated.
- `--time` and `--warmup` are in seconds for each workload (defaults: 30 and 5).
- `--rounds 5` runs every server five times, taking turns, and reports the median of the rounds. Use it when small differences matter: it evens out drift in the machine's state, and the report gains a table of the spread between rounds.
- `--also "Name=/path/to/server.ts"` adds a server that is not in the list, for comparing a local variant.

Besides requests per second, the report gives the server's CPU time for each request, read from the process around each load run. A server that answers with anything but a 2xx under load, or drops requests, is reported as failed.

Results are printed and written to `results.local.md`, which is not committed.
