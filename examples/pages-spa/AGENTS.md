# Instructions for coding agents

This is a single-page app built with [Bartok Pages](https://github.com/bartokjs/bartokjs/tree/main/packages/pages) and React. It has no server: The browser renders every page and loads its data.

Read `node_modules/@bartokjs/pages/llms.txt` before you write or change a page or a layout. It lists how Bartok Pages differs from other frameworks, and every page of its docs with a short description. The pages are Markdown files in `node_modules/@bartokjs/pages/docs`, and `single-page-apps.md` there describes what differs in an app with no server. See `node_modules/@bartokjs/react/readme.md` for the hooks and the link component. All of these files match the installed version.

`src/routes.gen.ts` and `src/routes.client.gen.ts` are generated from the files in `src/routes`. Don't edit them. Vite writes them again when it starts and when the pages change.
