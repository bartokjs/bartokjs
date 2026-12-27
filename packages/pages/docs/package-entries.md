# The package's entries

The package has five entries:

- `@bartokjs/pages` exports the functions and the types that pages and layouts use (`loaded()`, `redirect()`, `refused()`, `refusal()`, `serverForm()`, `serverMutation()`, `serverQuery()`), and the functions that the generated routes call.
- `@bartokjs/pages/client` exports `start()`, which the browser entry calls.
- `@bartokjs/pages/static` exports `staticFiles()`, which serves the client build's files on a server with a file system.
- `@bartokjs/pages/vite` exports the Vite plugins.
- `@bartokjs/pages/renderer` exports the types and the functions that a renderer package uses. A renderer connects a UI library to Bartok Pages.

The plugin sets `ssr.noExternal` for this package, so Vite bundles it into the server build, where it reads the build ID. Bartok is a peer dependency, so an app has one copy of it.
