# Instructions for coding agents

This app is built with [Bartok](https://github.com/bartokjs/bartokjs), the `bartokjs` package. Bartok differs from Express, Fastify, Hono, and Elysia: A route parameter is `/links/{id}` and not `/links/:id`, and a handler returns `json()` or `text()` and not a plain object.

Read `node_modules/bartokjs/llms.txt` before you write or change a route. It lists the differences, and every page of the docs with a short description. The pages are Markdown files in `node_modules/bartokjs/docs`, and they match the installed version.

`serve()` comes from `@bartokjs/uwebsockets` in this app. See `node_modules/@bartokjs/uwebsockets/readme.md` for its options, and for what's different on uWebSockets.js.
