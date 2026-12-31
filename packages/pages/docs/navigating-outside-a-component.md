# Navigating outside a component

A component navigates with the renderer's `Link` and `useNavigate()`. Code that isn't a component, such as a handler for a keyboard shortcut, uses the navigation that `start()` returns:

```tsx
// src/entry.client.tsx
import { start } from "@bartokjs/pages/client";
import {
  find,
  hooks,
  renderer,
  routes,
  services,
} from "./routes.client.gen.ts";

const navigation = await start({ routes, find, renderer, hooks, services });

addEventListener("keydown", (event) => {
  if (event.key === "?") void navigation.navigate("/help");
});
```

- `navigate(url, options)` navigates like a clicked `Link`, with the options `replace` and `scroll`. `replace: true` replaces the current history entry, where the navigation otherwise adds one. `scroll: false` keeps the scroll position and the focus, for a change that the visitor sees as a change within one page, such as a tab or a filter. It returns a promise of whether the page was shown.
- `location()` returns `current`, the URL of the page that's shown, and `pending`, the URL of the page that's being navigated to.
- `subscribe(listener)` calls the listener when the location changes, and returns a function that unsubscribes.
- `prefetch(url)` imports the modules of a URL's page before a navigation.

The promise resolves when the first page's modules and data are loaded, and the renderer has the page.
