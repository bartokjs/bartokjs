# Instructions for coding agents

This app is built with [Bartok Pages](https://github.com/bartokjs/bartokjs/tree/main/packages/pages) and React. Read `node_modules/@bartokjs/pages/llms.txt` before you write or change a page or a layout. It lists how Bartok Pages differs from other frameworks, and every page of its docs with a short description. The pages are Markdown files in `node_modules/@bartokjs/pages/docs`. See `node_modules/@bartokjs/react/readme.md` for the hooks and the link component. All of these files match the installed version.

`src/routes.gen.ts` and `src/routes.client.gen.ts` are generated from the files in `src/routes`. Don't edit them. Vite writes them again when it starts and when the pages change.

The server is a [Bartok](https://github.com/bartokjs/bartokjs) app, built with the `bartokjs` package. Bartok differs from Express, Fastify, Hono, and Elysia: A route parameter is `/links/{id}` and not `/links/:id`, and a handler returns `json()` or `text()` and not a plain object.

Read `node_modules/bartokjs/llms.txt` before you write or change a route. It lists the differences, and every page of the docs with a short description. The pages are Markdown files in `node_modules/bartokjs/docs`, and they match the installed version.
