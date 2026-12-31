# Reserved paths and query parameters

Bartok Pages reserves two things, and the app is free to name everything else:

- **Paths under `/_app`.**
  - `/_app/data<the page's path>/data.json`: a page's data, which the browser requests when it navigates to the page, with the page's query string. For `/orgs/acme?tab=2`, it's at `/_app/data/orgs/acme/data.json?tab=2`. A hook that depends on the path should call `pagePathOf(ctx.request)`, which returns the page's path for a request for the page and for a request for its data.
  - `/_app/fn/<id>`: the mutations and the queries. See [Mutations](mutations.md) and [Queries](queries.md) for their URLs. The URL doesn't have the path of the page that called the function, so `pagePathOf()` returns the function's own path for a call. A hook that guards by path doesn't run for it; see [A guard in a layout's hooks](pages-and-layouts.md#a-guard-in-a-layouts-hooks).
  - `/_app/assets/…`: the scripts and the style sheets that Vite built.
  - `/_app/shells/…`: the shells that a static site's build writes with `redirectsFile`. See [Static sites](static-sites.md).
  - A request for a path under `/_app/data` or `/_app/fn` that belongs to no page and no server function receives an empty 404 response, for every method. A catch-all page doesn't handle these paths.
- **Query parameters whose names begin with an underscore.**
  - `_action`, on a page's own URL and on its data URL: the name of the server form that's submitted there. It's removed from the URL that the visitor ends up at.
  - `_declined`, on a page's data URL: the pages that declined the path in the browser, by their numbers in the generated routes. The pages' data routes decline such a request, and the next page responds. See [Declining a page and rewriting in the browser](loading-data-in-the-browser.md#declining-a-page-and-rewriting-in-the-browser).
  - `_input`, on a query's URL: the query's argument, as devalue serialized it.
  - `_params`, on the URL of a mutation or a query: the path parameters of the page that it's called for, as JSON.

More reserved paths and query parameters may be added, so an app must not have a page under `/_app`, or a query parameter of its own whose name begins with an underscore.
