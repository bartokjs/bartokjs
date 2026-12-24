# Instructions for coding agents

This is a single-page app built with [Bartok Pages](https://github.com/bartokjs/bartokjs/tree/main/packages/pages) and React. It has no server: The browser renders every page and loads its data.

Read `node_modules/@bartokjs/pages/readme.md` before you write or change a page or a layout. Its section "Single-page apps" says what differs in an app with no server. See `node_modules/@bartokjs/react/readme.md` for the hooks and the link component. Both files match the installed version.

`src/routes.gen.ts` and `src/routes.client.gen.ts` are generated from the files in `src/routes`. Don't edit them. Vite writes them again when it starts and when the pages change.
