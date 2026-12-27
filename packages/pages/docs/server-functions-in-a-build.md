# Server functions in a build

A build only includes the server functions that the browser's code uses. `vite build` builds the client first, and then the server. A server form, a mutation, or a query has a route in the server build when its ID is in the client build.

- **A function that nothing uses has no route.** Its module isn't in the server build either, unless something else imports the module. The same goes for a function that's only used by a page whose mode is `"none"`, and for one that's only used behind a condition that's false in the build (`if (import.meta.env.DEV)`), because the bundler removes that code from the client build.
- **A function with `keepUntil` always has a route.** Use it for a function that only the tabs from before a deploy still call. See [Deploying a new version](deploying-a-new-version.md).
- **Choose a distinctive `id`** if you give a function one. The plugin looks for the ID as a string in the client build, so an unused function with the ID `"save"` stays in the build when the browser's code has the string `"save"` for something else. `"create-article"` is a better ID.
- **A function that shares a module with a used one has no route**, but its code is in the server build, because the server imports the whole module.
- **A server function needs a page.** A function in a file whose mode is `"none"` has no route, in development and in a build. A function in a module under a layout that only has such files has no route either: The layout's hooks and before-load functions guard the function, and they don't run for any page of the app. The build fails when a page of the app uses such a function. Move the function to a module that's under a page's layouts.
- **The generated routes file lists every server function** of the source folder that has a page, in development and in a build. In a build, the plugin gives the server a version of the file that only has the used ones.
- **In development, every server function has a route.** The development server doesn't bundle the browser's code, so it can't tell which ones are used.
- **A server that's built without the client has every server function too**: `vite build --ssr`, or a platform's plugin that builds the server before `pages()` does. The client has to be built by the same command, before the server.
