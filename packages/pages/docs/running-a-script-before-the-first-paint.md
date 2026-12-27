# Running a script before the first paint

When the browser keeps the choice of a dark mode (in `localStorage`, or as the system's preference), the page must apply it before the first paint, or a visitor sees the other theme for a moment. That requires an inline script in the document's head, which a browser runs as soon as it parses it, before any of the body exists. A layout adds the script in its `head`:

```tsx
// src/routes/layout.tsx
const THEME = `(function () {
  var chosen = null;
  try { chosen = localStorage.getItem("theme"); } catch (error) {}
  var dark = chosen
    ? chosen === "dark"
    : matchMedia("(prefers-color-scheme: dark)").matches;
  document.documentElement.classList.toggle("dark", dark);
})();`;

export const head: Levels["layout"]["head"] = {
  elements: [{ tagName: "script", key: "theme", textContent: THEME }],
};
```

- **The script owns the class**, and the app's own code changes it afterwards (`classList.toggle("dark")` in a button's handler, which also writes the choice to `localStorage`). The head only adds and removes the class names that it was given in `htmlClassNames`, so the two don't conflict. Don't name `dark` in a `head` as well.
- **Write it as an object**, and not as a function. The shell of a client-rendered page has the `head` of each level whose `head` is an object, so the script is in the document before the first paint for those pages too. A function waits for the page's data, which a shell doesn't have.
- **It runs once per document.** The browser doesn't touch the script that the server wrote, and navigating between the pages under the layout doesn't run it again. When the browser's head adds the script (after a navigation from a page outside the layout), it runs at that point, like any script that's inserted into a document.
- **With a `Content-Security-Policy`**, an inline script must be allowed, as anywhere. This script never changes, so its hash in the policy is enough. In an app whose policy has a nonce, the script receives the nonce, and needs no hash; see [Content security policy](content-security-policy.md).
- **A choice that's kept in a cookie** needs no script. A layout's `serverLoad` reads the cookie, and its `head` sets the class from the props (`(props) => ({ htmlClassNames: { dark: props.theme === "dark" } })`). The head owns the class in that case, and a shell without the page's data doesn't have it.

The script runs while the document is being parsed, before the first paint, for a server-rendered page and for both kinds of shell.
