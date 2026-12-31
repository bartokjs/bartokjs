# Benchmark results

On this API, Bartok and Fastify answered about the same number of requests a second on Node. In six runs, Bartok was between 2.7% and 5.6% ahead, and a difference of about 5% or less is uncertain in these runs. On Bun, Bartok and Elysia were as close, with Bartok 1% to 8% ahead. Bartok answered over 20% more requests a second than Hono and Elysia on Node, and about 10% more than Hono on Bun. At the same rate of requests, it used no more memory than the others on either runtime. On Node, the API started as fast on Bartok as on Hono, and in 50% to 60% of the time that it took on Fastify. On Bun, it started faster on Hono. This page has the numbers, how they were measured, and their limits.

The API is the [RealWorld](https://github.com/realworld-apps/realworld) backend (Conduit), written four times: on Bartok, Fastify, Hono, and Elysia. The four apps pass the same API tests and use the same in-memory store. See [the readme](readme.md#under-load) for how the load is generated.

## Requests a second on Node

Each column is one run on a separate machine. A figure says how many more requests a second Bartok answered than the other server in that run. It's calculated from the medians of five rounds.

| Compared with                     |  Run 1 |  Run 2 |  Run 3 |  Run 4 |  Run 5 |  Run 6 |
| --------------------------------- | -----: | -----: | -----: | -----: | -----: | -----: |
| Fastify, without response schemas |  +4.8% |  +5.6% |  +2.7% |  +3.2% |  +3.1% |  +3.1% |
| Fastify, with response schemas    | +16.4% | +19.7% | +15.4% | +11.3% | +17.5% | +10.2% |
| Hono, with fast-jwt               | +27.7% | +35.2% | +31.2% | +24.2% | +28.6% | +25.2% |
| Hono, with `hono/jwt`             | +46.4% | +53.6% | +47.4% | +37.8% | +48.0% | +36.4% |
| Elysia, with fast-jwt             | +26.6% | +34.4% | +32.1% | +25.9% | +24.2% | +26.6% |
| Elysia, with `@elysia/jwt`        | +46.1% | +54.6% | +47.3% | +40.9% | +43.9% | +40.7% |

Each framework has two rows. The first row of each pair is the one to compare Bartok with, because the two apps do the same work there:

- **Fastify's response schemas.** When a route declares a schema for its response, Fastify serializes the response from the schema, and leaves out every property that the schema doesn't declare. The Bartok app serializes with `JSON.stringify`, and so does the Fastify app without response schemas. Bartok and that app are within a few percent of each other. The Fastify app with response schemas does more for each response, and Bartok answered 10% to 20% more requests a second than it did.
- **The JWT library of the Hono and Elysia apps.** The Bartok and Fastify apps sign and verify tokens with [fast-jwt](https://github.com/nearform/fast-jwt). Hono and Elysia have JWT helpers of their own, `hono/jwt` and `@elysia/jwt`, which use Web Crypto. With fast-jwt in all four apps, the JWT library isn't part of the difference. With the frameworks' own helpers, it is.

The logs of the runs name the second row of each pair after the framework alone: "Fastify", "Hono", and "Elysia".

Elysia runs on Node through `@elysia/node`, and Hono through `@hono/node-server`.

## Requests a second on Bun

The same six runs, with the same apps on Bun. A figure says how many more requests a second Bartok answered on Bun than the other server did on Bun.

| Compared with                     |  Run 1 |  Run 2 |  Run 3 |  Run 4 |  Run 5 |  Run 6 |
| --------------------------------- | -----: | -----: | -----: | -----: | -----: | -----: |
| Elysia, with fast-jwt             |  +5.9% |  +5.8% |  +8.4% |  +2.4% |  +5.4% |  +1.1% |
| Elysia, with `@elysia/jwt`        | +34.1% | +26.6% | +26.4% | +26.4% | +35.3% | +27.6% |
| Hono, with fast-jwt               | +11.7% | +12.6% | +11.1% |  +9.7% | +10.5% | +10.1% |
| Hono, with `hono/jwt`             | +44.1% | +32.2% | +34.0% | +35.2% | +44.5% | +36.2% |
| Fastify, without response schemas | +21.2% | +22.4% | +23.4% | +23.6% | +19.9% | +26.4% |
| Fastify, with response schemas    | +57.9% | +61.3% | +58.7% | +46.4% | +54.5% | +47.4% |

- **Bartok, Hono, and Elysia use Bun's own server**, `Bun.serve()`: Bartok through its Bun adapter, and Elysia as it's built to.
- **Fastify uses Bun's implementation of `node:http`**, because Fastify has no adapter for `Bun.serve()`. Without response schemas, the Fastify app answered 1% to 10% more requests a second on Bun than on Node. With them, it answered fewer.
- **The pairs of rows** are the same as on Node, and the first row of each pair is the one to compare Bartok with.

## Bartok on uWebSockets.js and on Bun, compared with Node

The same Bartok app runs on [uWebSockets.js](https://github.com/uNetworking/uWebSockets.js) with `@bartokjs/uwebsockets`, in a Node process. No other app here runs on uWebSockets.js, so the comparison is with the same app on Node's own server and on Bun.

| Bartok                                |  Run 1 |  Run 2 |  Run 3 |  Run 4 |  Run 5 |  Run 6 |
| ------------------------------------- | -----: | -----: | -----: | -----: | -----: | -----: |
| On uWebSockets.js, compared with Node | +17.7% | +17.1% | +22.2% | +24.5% | +19.2% | +24.1% |
| On Bun, compared with Node            | +16.6% | +18.4% | +25.8% | +32.3% | +17.6% | +31.6% |
| On Bun, compared with uWebSockets.js  |  -1.0% |  +1.1% |  +2.9% |  +6.3% |  -1.4% |  +6.0% |

## Requests a second in each run

The medians of five rounds. The runs landed on four processor models, so compare the servers within a column and not across columns.

|                                   |         Run 1 |              Run 2 |                     Run 3 |         Run 4 |         Run 5 |         Run 6 |
| --------------------------------- | ------------: | -----------------: | ------------------------: | ------------: | ------------: | ------------: |
| Processor                         | AMD EPYC 9V45 | Intel Xeon 6973P-C | Intel Xeon Platinum 8573C | AMD EPYC 7763 | AMD EPYC 9V45 | AMD EPYC 7763 |
| **On Node**                       |               |                    |                           |               |               |               |
| Bartok                            |        21,662 |             14,803 |                    11,853 |         8,891 |        22,178 |         8,794 |
| Bartok, on uWebSockets.js         |        25,494 |             17,337 |                    14,485 |        11,065 |        26,441 |        10,916 |
| Fastify, without response schemas |        20,673 |             14,018 |                    11,543 |         8,615 |        21,506 |         8,533 |
| Fastify, with response schemas    |        18,616 |             12,362 |                    10,272 |         7,989 |        18,882 |         7,983 |
| Hono, with fast-jwt               |        16,969 |             10,953 |                     9,037 |         7,159 |        17,250 |         7,024 |
| Hono, with `hono/jwt`             |        14,796 |              9,637 |                     8,042 |         6,453 |        14,986 |         6,446 |
| Elysia, with fast-jwt             |        17,110 |             11,012 |                     8,970 |         7,061 |        17,862 |         6,949 |
| Elysia, with `@elysia/jwt`        |        14,823 |              9,576 |                     8,046 |         6,311 |        15,415 |         6,251 |
| **On Bun**                        |               |                    |                           |               |               |               |
| Bartok                            |        25,250 |             17,524 |                    14,909 |        11,761 |        26,074 |        11,574 |
| Fastify, without response schemas |        20,840 |             14,314 |                    12,084 |         9,514 |        21,743 |         9,154 |
| Fastify, with response schemas    |        15,995 |             10,864 |                     9,394 |         8,032 |        16,876 |         7,852 |
| Hono, with fast-jwt               |        22,615 |             15,558 |                    13,423 |        10,719 |        23,604 |        10,509 |
| Hono, with `hono/jwt`             |        17,524 |             13,258 |                    11,130 |         8,700 |        18,044 |         8,497 |
| Elysia, with fast-jwt             |        23,854 |             16,565 |                    13,749 |        11,480 |        24,748 |        11,452 |
| Elysia, with `@elysia/jwt`        |        18,831 |             13,839 |                    11,795 |         9,305 |        19,277 |         9,069 |

The log of each run has every round, the CPU time for a request, the latencies, and the statuses that each server answered with: [run 1](https://github.com/bartokjs/bartokjs/actions/runs/53015518873), [run 2](https://github.com/bartokjs/bartokjs/actions/runs/53015524606), [run 3](https://github.com/bartokjs/bartokjs/actions/runs/53015529654), [run 4](https://github.com/bartokjs/bartokjs/actions/runs/53015576140), [run 5](https://github.com/bartokjs/bartokjs/actions/runs/53015580193), and [run 6](https://github.com/bartokjs/bartokjs/actions/runs/53015584203). GitHub keeps a log for a limited time, so the tables on this page are the record.

## Memory

Each server received the same 4,000 requests a second for 20 seconds, which every server kept up with, so all of them did the same work. A figure is the median of three rounds, and a range is the lowest and the highest of the six runs.

|                                   | Resident memory when started, MB | Resident memory at its peak, MB | Heap in use after the load, MB | Allocated for a request, kB |
| --------------------------------- | -------------------------------: | ------------------------------: | -----------------------------: | --------------------------: |
| **On Node**                       |                                  |                                 |                                |                             |
| Bartok                            |                       166 to 170 |                      175 to 200 |                   36.4 to 36.5 |                15.9 to 16.0 |
| Bartok, on uWebSockets.js         |                       168 to 172 |                      190 to 198 |                           35.6 |                12.5 to 12.6 |
| Fastify, without response schemas |                       187 to 193 |                      202 to 209 |                   42.9 to 43.0 |                        16.0 |
| Fastify, with response schemas    |                       192 to 198 |                      205 to 209 |                           45.0 |                26.0 to 26.1 |
| Hono, with fast-jwt               |                       167 to 173 |                      202 to 210 |                   41.4 to 41.5 |                25.9 to 26.0 |
| Hono, with `hono/jwt`             |                       168 to 171 |                      202 to 205 |                   41.9 to 42.0 |                28.6 to 28.8 |
| Elysia, with fast-jwt             |                       167 to 170 |                      200 to 206 |                   39.1 to 39.2 |                22.0 to 22.2 |
| Elysia, with `@elysia/jwt`        |                       166 to 171 |                      201 to 206 |                   39.7 to 39.8 |                25.0 to 25.1 |
| **On Bun**                        |                                  |                                 |                                |                             |
| Bartok                            |                       119 to 121 |                      111 to 112 |                           21.5 |                             |
| Fastify, without response schemas |                       140 to 144 |                      156 to 161 |                           29.0 |                             |
| Fastify, with response schemas    |                       142 to 148 |                      171 to 174 |                           32.3 |                             |
| Hono, with fast-jwt               |                       124 to 126 |                      121 to 123 |                   22.6 to 22.8 |                             |
| Hono, with `hono/jwt`             |                       124 to 125 |                      122 to 125 |                   22.7 to 22.8 |                             |
| Elysia, with fast-jwt             |                       124 to 126 |                      125 to 130 |                   24.8 to 24.9 |                             |
| Elysia, with `@elysia/jwt`        |                       125 to 126 |                      129 to 132 |                           25.1 |                             |

- **Resident memory includes the filled store**, which is the same in every server, and whatever seeding it left behind. Compare the servers of one runtime with each other. The numbers aren't what an app needs.
- **The heap in use is measured after a garbage collection.** Node and Bun measure their heaps differently, so only resident memory compares between the two runtimes.
- **Bun doesn't report how much a process allocates**, so that column is empty there.
- **Bartok's peak on Node varied more between runs than the others' did**, from 175 MB to 200 MB. In each run, it was below the peak of every app on another framework, by 1.5 MB to 27 MB. On Bun, it was 10 MB or more below.

## Startup time

How long a server takes from the start of its process until it has answered a first `GET` and a first `POST` with a JSON body. Each figure is the median of 20 starts, in milliseconds. "No framework" is the runtime's own server without an app, which is the least that a process takes on that machine.

### The RealWorld API

The app on an empty store, with the libraries that it uses. The `POST` registers a user, so it validates a body and signs a token.

On Node, started from its TypeScript sources:

|              | Run 1 | Run 2 | Run 3 | Run 4 | Run 5 | Run 6 |
| ------------ | ----: | ----: | ----: | ----: | ----: | ----: |
| No framework |    63 |    77 |    98 |   104 |    63 |   107 |
| Bartok       |   140 |   167 |   219 |   232 |   139 |   240 |
| Hono         |   136 |   161 |   214 |   228 |   135 |   237 |
| Elysia       |   166 |   194 |   259 |   290 |   165 |   301 |
| Fastify      |   243 |   286 |   381 |   436 |   240 |   445 |

On Node, as one minified file that [Rolldown](https://rolldown.rs) bundled, as an app is deployed to a function:

|              | Run 1 | Run 2 | Run 3 | Run 4 | Run 5 | Run 6 |
| ------------ | ----: | ----: | ----: | ----: | ----: | ----: |
| No framework |    40 |    47 |    59 |    62 |    40 |    64 |
| Bartok       |    63 |    73 |    96 |   101 |    62 |   105 |
| Hono         |    64 |    76 |    98 |   103 |    63 |   106 |
| Elysia       |    73 |    85 |   111 |   117 |    72 |   122 |
| Fastify      |   120 |   142 |   188 |   199 |   119 |   207 |

On Bun, started from its TypeScript sources:

|              | Run 1 | Run 2 | Run 3 | Run 4 | Run 5 | Run 6 |
| ------------ | ----: | ----: | ----: | ----: | ----: | ----: |
| No framework |     8 |     9 |    10 |    10 |     8 |    11 |
| Bartok       |    52 |    58 |    81 |    82 |    50 |    86 |
| Hono         |    39 |    43 |    62 |    62 |    39 |    61 |
| Elysia       |    66 |    78 |   101 |   108 |    67 |   110 |
| Fastify      |   173 |   210 |   279 |   284 |   170 |   297 |

- **On Node, the apps on Bartok and on Hono started in the same time**: within 4% of each other from sources, and within 3% as one file. The app on Elysia took 15% to 25% longer than the one on Bartok, and the app on Fastify 71% to 98% longer.
- **On Bun, the app on Hono started first**, in about three quarters of the time that the app on Bartok took. The app on Elysia took 25% to 34% longer than the one on Bartok. The app on Fastify took more than three times as long.
- **Each app loads its own libraries**, and those take longer to load than Bartok or Hono do. The apps on Bartok and on Fastify load fast-jwt, the app on Hono loads `hono/jwt`, and the app on Elysia loads `@elysia/jwt`. The apps on Bartok and on Hono validate with Zod, and those on Fastify and on Elysia with TypeBox. So a difference between two apps here isn't the difference between their frameworks alone. The next section has that.

### Two routes

An app with a `GET` route and a `POST` route that returns its JSON body, and no other library. This is the framework's own share of the startup time.

On Node, started from its TypeScript sources:

|              | Run 1 | Run 2 | Run 3 | Run 4 | Run 5 | Run 6 |
| ------------ | ----: | ----: | ----: | ----: | ----: | ----: |
| No framework |    63 |    77 |    98 |   104 |    63 |   107 |
| Bartok       |    80 |    98 |   124 |   129 |    80 |   134 |
| Hono         |    83 |    96 |   125 |   134 |    82 |   139 |
| Elysia       |   138 |   161 |   216 |   238 |   138 |   244 |
| Fastify      |   124 |   146 |   189 |   204 |   121 |   207 |

On Node, as one minified file:

|              | Run 1 | Run 2 | Run 3 | Run 4 | Run 5 | Run 6 |
| ------------ | ----: | ----: | ----: | ----: | ----: | ----: |
| No framework |    40 |    47 |    59 |    62 |    40 |    64 |
| Bartok       |    47 |    55 |    70 |    74 |    46 |    77 |
| Hono         |    49 |    57 |    73 |    76 |    48 |    78 |
| Elysia       |    62 |    74 |    94 |   100 |    63 |   104 |
| Fastify      |    62 |    72 |    94 |    98 |    61 |   102 |

On Bun, started from its TypeScript sources:

|              | Run 1 | Run 2 | Run 3 | Run 4 | Run 5 | Run 6 |
| ------------ | ----: | ----: | ----: | ----: | ----: | ----: |
| No framework |     8 |     9 |    10 |    10 |     8 |    11 |
| Bartok       |    19 |    20 |    26 |    26 |    18 |    29 |
| Hono         |    13 |    14 |    18 |    19 |    13 |    20 |
| Elysia       |    56 |    66 |    88 |    92 |    56 |    91 |
| Fastify      |    82 |    93 |   124 |   131 |    80 |   137 |

### The size of the bundled file

The size of the one file that each app was bundled into, minified, and its size after gzip. It doesn't depend on the machine.

|         | The RealWorld API, kB | Compressed, kB | Two routes, kB | Compressed, kB |
| ------- | --------------------: | -------------: | -------------: | -------------: |
| Bartok  |                   293 |             85 |             78 |             26 |
| Hono    |                   153 |             46 |             43 |             16 |
| Elysia  |                   485 |            135 |            454 |            125 |
| Fastify |                   799 |            224 |            629 |            176 |

## How it was measured

- **The machines** are GitHub-hosted `ubuntu-latest` runners: Ubuntu 26.04 with Linux 7.0, and 4 virtual CPUs (2 cores with 2 threads each). The server and the load generator run on the same machine.
- **The versions** are Node 26.15.1, Bun 1.5.0, Bartok 0.16.1 (commit `fde1b23`), uWebSockets.js 20.72.0, Fastify 5.12.10, Hono 5.0.6 with `@hono/node-server` 2.2.0, Elysia 1.4.34 with `@elysia/node` 1.4.7, fast-jwt 6.3.8, Rolldown 1.6.0, and [Vegeta](https://github.com/tsenart/vegeta) 12.13.0.
- **The load** is a mix of requests to the API's 19 routes and to the app's pages, which stand-ins answer with a line of text. The mix is weighted the way an app's traffic is: mostly reads, some writes, and about one request in twenty that's junk (scanner probes, misspelled paths, and wrong methods). Every server gets the same 200,000 requests over 64 connections, as fast as it answers them, after 20,000 requests that aren't counted.
- **A run has five rounds.** In a round, each of the fifteen servers is started, loaded, and stopped in turn. The order changes from round to round.
- **A run fails if the servers answer differently:** if one answers with a 5xx, or if its count of a status differs from the first server's by more than 0.5% of the requests.
- **Memory and startup time** are measured after the load, in the same run and on the same machine.
- **The runs** were started on 2026-12-31 at 18:17 UTC, within half a minute of each other, each on a runner of its own.

## Limits of these numbers

- **Requests a second depend on the machine.** Bartok's median on Node went from 8,794 to 22,178 between runs, depending on the processor model. Only the ratios within a run carry over.
- **A difference of about 5% or less is uncertain.** The rounds of one server in one run were between 0.4% and 13.8% apart, because a runner is a shared machine.
- **Deno wasn't measured.**
- **The store is in memory.** In an app that waits for a database, the framework is a smaller part of each request, and the differences between frameworks are smaller.
- **Startup time is a process that starts on a running machine**, with its files already in the system's cache. It isn't the cold start of a function on a platform, which also includes what the platform does before it starts the process.
- **This is one API with one mix of traffic.** [`tests/speed`](../speed) compares the frameworks on three small routes.

## Running it yourself

The workflow [`bench.yml`](../../.github/workflows/bench.yml) made these runs. In a fork, start it with the servers of this page:

```sh
gh workflow run bench.yml -f only=bartok-plain,fastify,fastify-plain-json,hono,hono-fast-jwt,elysia,elysia-fast-jwt,bartok-uws,bartok-bun,fastify-bun,fastify-bun-plain-json,hono-bun,hono-bun-fast-jwt,elysia-bun,elysia-bun-fast-jwt
```

The report is in the run's summary. See [the readme](readme.md#under-load) for running the load on your own machine.
