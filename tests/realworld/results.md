# Results under load

Bartok answered 12% to 16% more requests a second than Fastify on this API, in each of six runs on Node. This page has the numbers, how they were measured, and their limits.

The API is the [RealWorld](https://github.com/realworld-apps/realworld) backend (Conduit), written four times: on Bartok, Fastify, Hono, and Elysia. The four apps pass the same API tests and use the same in-memory store. See [the readme](readme.md#under-load) for how the load is generated.

## Bartok's lead in each run

Each column is one run on a separate machine. A figure says how many more requests a second Bartok answered than the other server in that run. It's calculated from the medians of five rounds.

| Compared with                     |  Run 1 |  Run 2 |  Run 3 |  Run 4 |  Run 5 |  Run 6 |
| --------------------------------- | -----: | -----: | -----: | -----: | -----: | -----: |
| Fastify                           | +13.8% | +15.5% | +14.6% | +12.1% | +12.7% | +12.6% |
| Fastify, without response schemas |  +4.2% |  +1.4% |  +1.1% |  +3.0% |  -1.4% |  +2.3% |
| Hono                              | +32.4% | +41.4% | +39.7% | +33.9% | +35.2% | +40.7% |
| Hono, with fast-jwt               | +21.9% | +29.4% | +22.0% | +21.5% | +22.3% | +22.4% |
| Elysia                            | +37.5% | +38.8% | +39.6% | +37.8% | +43.0% | +44.7% |
| Elysia, with fast-jwt             | +25.6% | +26.5% | +23.6% | +23.3% | +22.3% | +29.3% |

Each app is written the way its framework is meant to be used. Three rows are variants that remove one difference between the apps:

- **Fastify, without response schemas.** The Fastify app declares a schema for each response, and Fastify serializes the response from the schema. The Bartok app serializes with `JSON.stringify`. This variant removes the response schemas, so both apps serialize the same way. Bartok and this variant are within a few percent of each other, which these runs can't tell apart. Most of Bartok's lead over the Fastify app comes from the response schemas.
- **Hono, with fast-jwt, and Elysia, with fast-jwt.** The Bartok and Fastify apps sign and verify tokens with [fast-jwt](https://github.com/nearform/fast-jwt). The Hono and Elysia apps use `hono/jwt` and `@elysia/jwt`, which use Web Crypto. These variants use fast-jwt too, so the JWT library isn't part of the difference.

Elysia runs on Node here, through `@elysia/node`. Elysia is built for Bun, and these runs say nothing about it there.

## Requests a second in each run

The medians of five rounds. The runs landed on three processor models, so compare the servers within a column and not across columns.

|                                   | Run 1 |  Run 2 |  Run 3 | Run 4 |  Run 5 |  Run 6 |
| --------------------------------- | ----: | -----: | -----: | ----: | -----: | -----: |
| Processor (AMD EPYC)              |  7763 |   9V74 |   9V74 |  7763 |   9V45 |   9V45 |
| Bartok                            | 8,526 | 12,625 | 12,506 | 8,622 | 19,538 | 20,832 |
| Fastify                           | 7,492 | 10,927 | 10,914 | 7,689 | 17,329 | 18,493 |
| Fastify, without response schemas | 8,181 | 12,454 | 12,375 | 8,374 | 19,814 | 20,372 |
| Hono                              | 6,441 |  8,926 |  8,951 | 6,439 | 14,454 | 14,809 |
| Hono, with fast-jwt               | 6,996 |  9,754 | 10,247 | 7,098 | 15,980 | 17,013 |
| Elysia                            | 6,202 |  9,093 |  8,956 | 6,255 | 13,659 | 14,393 |
| Elysia, with fast-jwt             | 6,787 |  9,984 | 10,118 | 6,992 | 15,972 | 16,112 |

The log of each run has every round, the CPU time for a request, the latencies, and the statuses that each server answered with: [run 1](https://github.com/bartokjs/bartokjs/actions/runs/51372446289), [run 2](https://github.com/bartokjs/bartokjs/actions/runs/51372452677), [run 3](https://github.com/bartokjs/bartokjs/actions/runs/51372460250), [run 4](https://github.com/bartokjs/bartokjs/actions/runs/51376842518), [run 5](https://github.com/bartokjs/bartokjs/actions/runs/51376851658), and [run 6](https://github.com/bartokjs/bartokjs/actions/runs/51376861840). GitHub keeps a log for a limited time, so the tables on this page are the record.

## How it was measured

- **The machines** are GitHub-hosted `ubuntu-latest` runners: Ubuntu 26.04 with Linux 7.0, and 4 virtual CPUs (2 cores with 2 threads each). The server and the load generator run on the same machine.
- **The versions** are Node 26.15.1, Bartok 0.1.1 (commit `167603d`), Fastify 5.12.8, Hono 4.13.21 with `@hono/node-server` 2.1.11, Elysia 1.4.32 with `@elysia/node` 1.4.7, and [Vegeta](https://github.com/tsenart/vegeta) 12.13.0.
- **The load** is a mix of requests to the API's 19 routes and to the app's pages, which stand-ins answer with a line of text. The mix is weighted the way an app's traffic is: mostly reads, some writes, and about one request in twenty that's junk (scanner probes, misspelled paths, and wrong methods). Every server gets the same 200,000 requests over 64 connections, as fast as it answers them, after 20,000 requests that aren't counted.
- **A run has five rounds.** In a round, each server is started, loaded, and stopped in turn. The order changes from round to round.
- **A run fails if the servers answer differently:** if one answers with a 5xx, or if its count of a status differs from the first server's by more than 0.5% of the requests.
- **The runs** were started on 2026-12-23: runs 1 to 3 at 15:44 UTC, and runs 4 to 6 at 16:05 UTC.

## Limits of these numbers

- **Requests a second depend on the machine.** Bartok's median went from 8,526 to 20,832 between runs, depending on the processor model. Only the ratios within a run carry over.
- **A difference under 5% can't be read from these runs.** The rounds of one run were between 2% and 21% apart, because a runner is a shared machine.
- **Only Node was measured.** None of these runs used Bun or Deno.
- **The store is in memory.** In an app that waits for a database, the framework is a smaller part of each request, and the differences between frameworks are smaller.
- **This is one API with one mix of traffic.** [`tests/speed`](../speed) compares the frameworks on three small routes.

## Running it yourself

The workflow [`bench.yml`](../../.github/workflows/bench.yml) made these runs. In a fork, start it with `gh workflow run bench.yml`. The report is in the run's summary. See [the readme](readme.md#under-load) for running the load on your own machine.
