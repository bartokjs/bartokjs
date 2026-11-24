# Speed benchmarks

Compares Bartok with other HTTP frameworks on three workloads: a plain text response (Ping), a route parameter with a query string (Query), and a JSON body echoed back (Body). Each framework has one file in `src/` that serves the same three routes on port 3000.

The runner starts each server in turn, checks that it answers correctly, and loads it with [bombardier](https://github.com/codesenberg/bombardier) over 500 connections. `bombardier` must be on the `PATH`, and so must `bun` and `deno` for their runs.

```sh
pnpm build                # the Bartok case imports the built package
pnpm --filter @bartokjs/tests-speed bench
```

A full run takes close to an hour. For a partial run, pass filters:

```sh
pnpm --filter @bartokjs/tests-speed bench --runtime Node --entry Bartok --entry Fastify --time 10
```

- `--runtime` and `--entry` may be repeated.
- `--time` and `--warmup` are in seconds for each workload (defaults: 30 and 5).

Results are printed and written to `results.local.md`, which is not committed.
