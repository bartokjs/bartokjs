# Bartok Pages

Pages for a [Bartok](../bartok) app: pages with layouts, rendered on the server and hydrated in the browser, with their data from the server, their styles and scripts in the document, a head that each page and layout says, and gone between in the browser without loading a document. It knows no UI library: a renderer is a package of its own: there is one for [Preact](../preact) and one for [React](../react).

It is a preliminary version, not published, and what it is tried in is the [playground](../../playground).

## In an app

An app is built with Vite. Its config has the plugins of this package and of a renderer, and something that runs the server's entry in development (the playground has [vavite](https://github.com/cyco130/vavite)):

```ts
import { fsRoutes, routes } from "@bartokjs/pages/vite";
import { preactRenderer } from "@bartokjs/preact/vite";

export default defineConfig({
  plugins: [preactRenderer(), fsRoutes(), routes()],
});
```

`routes()` writes two files from the pages of `src/routes`, which are committed: `src/routes.gen.ts`, which the server's entry uses (`bartok().use(pages)`), and `src/routes.client.gen.ts`, which the browser's entry gives to `start()` of `@bartokjs/pages/client`. The app's `tsconfig.json` has `"@bartokjs/pages/env"` among its `types`, for the imports that the server's file has.

How a page is rendered for a request is what its levels export as `renderOptions`: an object, or a function that says it from the context of the request, which may give a promise. What the levels say is one object, the inner level's over the outer's, key by key, and the page's renderer is given it. The pages themselves know `stream`: `false` for a page that may not be sent bit by bit. It is sent whole then, when all of it has been rendered, which is what a reader that runs no scripts should have:

```ts
// src/routes/layout.tsx
import { isbot } from "isbot";
import type { RenderOptions } from "@bartokjs/pages";

export function renderOptions(ctx: Levels["layout"]["ctx"]): RenderOptions {
  return { stream: !isbot(ctx.request.headers.get("user-agent")) };
}
```

It is the server's alone (the browser's module has none of it), and it is asked only when a document is rendered: unlike a hook of a layout, it does not have the pages under it ask the server on every navigation. A hook that makes something for the rendering (a nonce) puts it into the context under a name of its own, for the function to read.

What the app puts into the context before the pages (a session) is there for every level when it runs. For it to be in their types, the app has it in a chain of a module of its own, and `routes()` is told of the chain:

```ts
// src/shared.ts
export const shared = chain<BaseContext>().use(cookies()).use(session());

// src/entry.server.ts: once, for the pages and for everything else after it
bartok().use(shared).use("/api", api).use(pages);

// vite.config.ts
routes({ context: { module: "src/shared.ts", export: "shared" } });
```

A hook there that goes by the path of the request (a redirect of old addresses, a guard of everything under `/admin`) is asked twice for a page: for the page, and at another path for its data, when the browser goes there by a link (`/_app/data/admin/users/data.json`). `pagePathOf(ctx.request)` is the page's path for both. A guard is better off as a hook of the layout whose pages it guards (`serverHooks`): that runs for those pages and for their data without asking where it is. What such a hook of the app answers a request for data with is no data, so the browser loads the page in full, and is answered the same way again.

The written routes import the type of that chain, every level begins with it (`Levels["layout"]["ctx"].session`), and `pages` requires it: an app that uses the pages without the chain before them does not compile. A string names a module whose default export is the chain. The module must not import the written routes. What the pages alone need can be a hook of the root layout (`serverHooks`) in its place, which needs none of this.

What the package has for whom:

- `@bartokjs/pages`: for the pages and layouts (`loaded()`, `redirect()`, `refused()`, `serverForm()`, `serverMutation()`, `serverQuery()`, the types), and for the written routes.
- `@bartokjs/pages/client`: for the browser's entry.
- `@bartokjs/pages/vite`: the plugins.
- `@bartokjs/pages/renderer`: for a renderer, which is a UI library's side of all this.

The core is a part of what Vite builds for the server (`ssr.noExternal`, which the plugin sets): it reads the name of the build there. Bartok is a peer, of which an app has one.

## A page or a layout

A file of `src/routes` is a page (`*.page.*`) or a layout (`layout.*`, or with a name before it: `app.layout.*`). A page's path is made of its folders and its name:

- `users/[id].page.tsx` is at `/users/{id}`, and `docs/[...rest].page.tsx` has the rest of a path under `/docs`.
- A name in parentheses is not in the path: `(home).page.tsx` is the page of its folder, and `(app)/settings.page.tsx` is at `/settings`.
- Two dashes are a slash: `project--[id].page.tsx` is at `/project/{id}`, without a folder for it. A path that has two dashes in it is not written with a file's name: a dash written as `%2D` would be one (Bartok reads a pattern as it reads a path, where `%2D` is a dash), and what was built runs so, but Vite's development server does not give a browser a module with a `%` in its name. Such a page is one from configuration, which has whatever pattern it says.
- A name need not be ASCII: `ürün/[şehir].page.tsx` is at `/ürün/{şehir}`, for a request that has it percent-encoded as well. A letter with a mark can be written as one character or as the letter and the mark (the composed and the decomposed forms of Unicode, NFC and NFD), and a file system may keep a name decomposed without anybody having chosen that. So a file's name is brought to the composed form for its path, which is what a browser sends for what is typed or linked. A request is matched as it came: one with the path decomposed is not that page, and a parameter has the form it was sent in.
- Two pages at one path are a page behind a condition and the page for everybody else: `(member)/(home).page.tsx` and `(visitor)/(home).page.tsx` are both at `/`. The first, in the order of the files' names, says that it is not there by returning Bartok's `NO_MATCH` from its `serverLoad`, its `serverBeforeLoad` or a hook, or a layout that is its own does, and the next one answers, in a document and when the browser goes there. The first has to have one of those, in a level that the next is not behind too: otherwise the next would never be reached, and the routes are refused when they are written. Either of the two can be the browser's to render (see "Who renders a page"). Where it is the first, its shell is the document for everybody, since nothing of a page runs for a shell, and the condition is asked with the page's data: so the status of that document says nothing of who it is for. File names can say a path in more than one way by mistake (`a/b.page.tsx` and `a--b.page.tsx`, `[id].page.tsx` and `[slug].page.tsx` in one folder), and this is how that is told.
- A layout is one of the pages of its folder and of the folders inside, the outermost first and by name in a folder. Folders decide that, and not paths: a group in parentheses has a layout of its own, and `admin--stats.page.tsx` is not behind the layout of the folder `admin`.

A page or a layout may export:

- `default`: the component. A layout's is optional, and gets `children`.
- `serverLoad(ctx)`: the level's data. It returns the props, or `loaded()` to say more, or another outcome.
- `clientLoad(context)`: the level's data as the browser makes it, in the place of the server's. See "A load of the browser" below.
- `clientBeforeLoad(context)` (a layout's alone): the before-load of the browser, which runs there before the server is asked and before any load. See the same section.
- `serverBeforeLoad(ctx)` (a layout's alone): runs before the levels further in, and what it returns is in their `ctx.locals`.
- `serverHooks`: a chain of Bartok, for the routes of the pages under it. A plugin that knows nothing of pages can be used as it is (`src/auth.ts`, which the members' layout uses). What a hook answers a request with is read so:
  - An error by name (`fail(ctx, "unauthenticated", 401, details)`) is a failure of the level: its `Boundary` is given the status and, as its data, `{ name, details }` (`NamedFailure`), for a page and for its data alike. Both are sent to the browser, so the details are what a visitor may see, and what devalue can write. The headers of the error are kept.
  - A redirect (a typed response with a status of 301, 302, 303, 307 or 308 and a `location`) is one for a page. The data route says it in its body, with the other headers kept, and the browser goes there without loading a document.
  - Anything else is the hook's own answer (a 429, a `Response`), for a page and for its data; the browser, which asked for data and got none, loads the page in full and is given the same.
  - An error map (`errorMap()`) in the hooks says what a name is answered with in place of the failure: a redirect to a login page, say, which is then a redirect as above.
  - A before-load and a load may return a response too, and it means the same.
- `renderOptions`: how the pages of the level are rendered, as above. A level whose hooks, before-load or load failed says none, and neither do those inside it.
- `common`: what the level takes from the common part that any level's load may set (`loaded(props, { common })`), with what it is when none does. It is no component, and a refresh of components need not mind it: in development an edit of it is shown without loading the document, and an edit of the component beside it keeps the state (see `hot.ts` below). The same holds for `head` and `boundaryHead`.
- `Boundary`: what is rendered when the level, or one further in without its own, refuses or fails. In the browser it also stands for a level that throws while it is rendered (its component, or anything inside it that no error boundary of the app's own catches): the layouts outside the level stay as they are, the boundary is given what was thrown as `error` beside the status 500, and the level is rendered again when the page is shown again, by a navigation or after a form. The error is said as the browser says one that nothing caught (`reportError`), so what collects an app's errors hears of it. A boundary that throws itself gives way to the next one outward, and the last of them to the renderer's plain one. On the server it stands for such a level too, in a page that is rendered again for it: nobody says there which level threw, so the page is rendered with its own level failed, and if that throws as well, with the layout around it, and so on outward, until something renders. The status is 500, the boundary is given no `error` (what was thrown stays on the server, where it is reported once), and nothing of the levels inside is sent, as when a load throws. A page that does not throw is rendered once. What throws inside a `<Suspense>` of a page that streams is not this: the page has been begun then, and the part is the browser's to render. **In development the browser is told what was thrown on the server** and shows it over the page, in the overlay of Vite's client: the message and the stack, with the files as they are written, for a hook, a before-load, a load, a component that the server renders, a server form and a mutation or a query. (Where Vite itself is run by Bun or by Deno the stack has the lines of what Vite made of a file, unless Vite's module runner is told to find them by itself: `sourcemapInterceptor: "prepareStackTrace"` in the `runnerOptions` of the server's environment. It asks the runtime otherwise, and those two do not do it.) The page under it is the boundary, as it will be when the app is built, where nothing of what was thrown leaves the server.
- `head`: what the level says of the document's head: an object (`{ title, description, canonical, "og:title", htmlAttributes, bodyAttributes, htmlClassNames, bodyClassNames, elements }`), or a function that gives one from the props of the level's component and from where the page is, `(props, { url, params }) => ({ title: props.name })`. It is no component and calls no hooks: the server and the browser both call it, with the same data, before anything is rendered. `Levels["…"]["head"]` is its type for a level, with the level's props and the parameters of its path; `HeadOf` is the type without them. The inner level's is over the outer's, tag by tag. A script among its `elements` is written as it is, before the style sheets where it has no `async`, `defer` or `type`: see "A script before anything is painted" below.
- `boundaryHead`: the same for the level's `Boundary`, while that is shown: its props are the boundary's (`{ status, data }`, and `error` for what was thrown in the browser). The levels outside the one that failed say their `head` as ever; those from it inward say nothing. Its type is `BoundaryHead`.

## A script before anything is painted

A dark mode that the browser keeps (a choice in `localStorage`, or the system's) has to be known before the first paint, or a visitor sees the other one for a moment. That takes a script in the head of the document, which a browser runs where it reads it, before anything of the body is there. A layout says it in its `head`:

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

- **The class is the script's**, and the app's own code changes it afterwards (`classList.toggle("dark")` in a button, with the choice written to `localStorage`). The head adds and removes the names that it was told (`htmlClassNames`) and no other, so the two do not meet: do not name `dark` in a `head` too.
- **Say it as an object**, not from a function: the shell of a page that the browser renders has the `head` of its levels that are objects, so the script is there before the first paint for those pages too. A function waits for the page's data, which a shell has none of.
- **It runs once for a document.** The browser's head takes the script that the server wrote as it is, and going from page to page under the layout does not run it again. Where the browser's head adds it (coming from a page outside the layout), it runs then, as any script that is put into a document does.
- **With a `Content-Security-Policy`** an inline script has to be allowed, as anywhere. This one is fixed, so its hash in the policy does that. Not tried here, and the pages have nothing for a nonce yet.
- **A choice in a cookie** needs no script: a layout's `serverLoad` reads it and its `head` says the class from the props (`(props) => ({ htmlClassNames: { dark: props.theme === "dark" } })`). The class is the head's then, and a shell without the page's data has none of it. This way was not tried in a browser.

Tried in Chromium, in the tests of `tests/pages`: for a page that the server renders and for both kinds of shell the script has run while the document was read, before the first paint.

## A load of the browser

A level's `clientLoad` runs in the browser and nowhere else, for what only a browser has (what it stored, a cache of its own) and for what the server need not be asked for:

```tsx
import type { Levels } from "../routes.gen.ts";

type Level = Levels["inbox.page"];

export function serverLoad(ctx: Level["ctx"]) {
  return { messages: messagesOf(ctx.user) };
}

export async function clientLoad({ serverData }: Level["client"]) {
  return { ...(await serverData()), draft: localStorage.getItem("draft") };
}

export default function Inbox(props: Level["props"]) {
  // The server rendered without the draft.
  return <Compose draft={"draft" in props ? props.draft : null} />;
}
```

- **What it returns is the level's data**, in the place of what `serverLoad` gave. A level without one is a level whose `clientLoad` returns `serverData()` as it is. It can return `redirect()` and `refused()` as a `serverLoad` can, and what it throws is a failure of the level with a 500, said as the browser says an error.
- **What it is given** (`Levels["…"]["client"]`): `params`, `url`, a `signal` that is aborted when the page is not going to be shown after all, `locals` (what the before-loads of the browser gave, below), `serverData()`, a promise of what the level's `serverLoad` gave (nothing in it for a level without one), and `served`, the same data where it is here already.
- **A load for both sides** is a pair that calls one function: `serverLoad` for a document, and a `clientLoad` that does not ask the server for a navigation. `served` keeps the pair from making the same twice: it is the level's server data for the page that the server rendered, for a shell that came with data and after a form (whose answer has the page's data), and `undefined` for a navigation and a refetch. So `clientLoad: (c) => c.served ?? getPosts(c.params.tag)`. It is an object with nothing in it where the `serverLoad` returned nothing.
- **The server is asked once** for all of a page's levels, as ever. A `clientLoad` does not wait for that request unless it asks, so what it fetches by itself is on its way beside it, and the loads of a page's levels run together.
- **The server is not asked at all** where every level of the page that has something of the server (hooks, a before-load, a load) has a `clientLoad` too, and none of them calls `serverData()`: a load that has what it needs, in a cache of its own, shows the page without the server. The request is made when the first of them asks. Nothing of the server runs for a navigation that asks nothing, a hook that guards the page included: giving the layout with the guard a `clientLoad` is what says that this is meant. A level of the server without a `clientLoad` has the server asked at once, as before.
- **On the server** the page is rendered with what `serverLoad` gave, and the browser takes it over with the same. `clientLoad` runs right after that, with `serverData()` answered from the document, and the page is rendered again with what it returned (not when that is the server's data as it was). So a level's props are one or the other, and their type says so: `Levels["…"]["props"]` is the server's data or the browser's, and a component reads what only the browser adds as something that may not be there.
- **A page that the browser renders** (below) has it from its first render: there is nothing to take over.
- **When the server answers with something else** (a redirect, a level that refused, another page) that is what happens, and what the `clientLoad`s made is not used.
- **Asking again** (`useRefetch()`) and a form that is sent run it again, as they ask the server again.
- **The server's build has none of it**, nor what only it imported, as the browser's has no `serverLoad`.
- **What is not there**: `loaded()`'s options (`common`, a status, headers) are the server's and are not read from a `clientLoad`; and `NO_MATCH` and `rewrite()` are the server's.

A layout's `clientBeforeLoad` is the before-load of the browser, for what the loads under it share and for what can be decided without the server:

```tsx
export function clientBeforeLoad({
  url,
}: Levels["app/layout"]["clientBefore"]) {
  const session = readSession();
  if (!session) return redirect(`/login?from=${url.pathname}`);
  return { cache: cacheFor(session) };
}
```

- **When it runs**: whenever the browser puts a page under the layout together, after those of the layouts outside, before any `clientLoad`, and before the server is asked. For the page that the server rendered it runs once the browser has taken the page over, just before the `clientLoad`s.
- **What it returns** is in the `locals` of the layouts further in and of every `clientLoad` from its own level inward, typed by the written routes. These are the browser's: the `ctx.locals` that `serverBeforeLoad` gives are the server's, and neither side has the other's.
- **`redirect()`** sends the browser elsewhere, and the server is not asked for the page. **`refused()`**, and what it throws, is a failure of its level: the levels from it inward load nothing, and the layouts outside are shown with their data, for which the server is asked as for any page (it may refuse a level further out, which is then what is shown).
- **The server's hooks and before-loads still guard the page's data.** This one decides what the browser shows, with what the browser knows.
- **The request for the server's data waits for it**, for the pages under a layout that has one: it no longer leaves together with the request for the page's modules.

## Who renders a page

The server renders a page and the browser takes it over, unless the page is said to be the browser's to render: its mode is `"client"`. `fsRoutes()` is told by a function, which is asked about each page when the routes are collected:

```ts
fsRoutes({
  mode: (route) =>
    route.pattern.startsWith("/app")
      ? "client"
      : route.pattern.startsWith("/dev") &&
          process.env.NODE_ENV === "production"
        ? "none"
        : undefined,
});
```

It is given the page's `pattern`, its file (`page`) and its `layouts`, and runs where Vite's config does, so the command and the environment are at hand. What it may say:

- `"hydrate"`, or nothing: the page is rendered on the server and taken over.
- `"client"`: the document of the page is a shell, the same whoever asks: an empty root, the style sheets and the modules of the page's levels, and the browser's entry. Nothing of the page runs for it, no hook, no before-load and no load. Of the head it has what the levels say without the page's data: a `head` that is an object, and none that is a function, which the browser calls when the page is there. So what an object says is said to everybody, as the modules are. The browser finds the page by its path, as it does for a link, asks for the page's data if a level has anything of the server, and renders. So what guards the page answers when its data is asked for, and not for the document: a redirect is followed in the browser, a refusal is the level's `Boundary` there, and the document's own status is 200.
- `{ mode: "client", data: true }`: a shell with the page's data and head in it. The hooks, the before-loads and the loads run for the document as for any page's, so the status and the headers are the page's, a redirect is one of the document, the head is in what was sent, and the browser asks for nothing before it renders.
- `"none"`: the file is no page of the app. For pages of development alone, as a rule.

What follows from it:

- **The server's build has no component of such a page**, and none of a layout whose pages are all such: `default` and `Boundary` are taken out of the server's module, with what only they used. So a page of the browser may import what only a browser can load, at the top of its module. A layout that has a page for the server to render too is whole on both sides.
- **A form of such a page** is sent by the script, to where the page's data is: there is no form before the script runs, so the page takes none at its own address.
- **What cannot be shown at the document's own address is not loaded again**, since the same shell would come. Where the server answers the request for the data with something that is no data (a hook's own 403, a page of a host), the browser shows the renderer's plain boundary with that status, or 500.
- **A page is found by its path there.** A hook of the app's before the pages that rewrites to a `client` page without data of the server is not followed: the browser knows no page of the path that it is at.
- A plugin that gives pages says the same in what it gives: `{ pattern, page, layouts, mode: "client", data: true }`.

What is not there yet: a mode for a page that is the server's alone, something to show in the root before the script has run (an app's own CSS can say it for now: `#root:empty::before`), layouts that the server renders around a page that it does not, and loads that run in the browser.

## Server forms

A server form is a function of the server that a `<form>` is sent to. It works without a script in the browser, and where one runs it is sent without loading a document.

```tsx
import { redirect, serverForm } from "@bartokjs/pages";
import { useForm } from "@bartokjs/react";

const createProject = serverForm(NewProject, async (ctx, input) => {
  const project = await projects.create(input);
  return redirect(`/projects/${project.id}`);
});

export default function Projects() {
  const form = useForm(createProject);
  return (
    <form {...form.props}>
      <input name="name" />
      <button disabled={form.pending}>Create</button>
    </form>
  );
}
```

- **Where it is written.** As the value of a `const` at the top of a module, exported or not: a page, a layout, or a component's own file. The plugin finds it there. A call of `serverForm()` anywhere else (inside a component, wrapped in a function of your own) is an error of the build, since the plugin could not name it. A page or a layout does not export one: what a level exports is known by name.
- **What the browser is given** is the form's name and nothing else: the function, the schema if nothing else uses it, and what only they imported are taken out of the browser's module, as a level's `serverLoad` is. The name is made of the module's path and the variable's name and says neither.
- **What the function is given**: the context of the request, as the layouts above the server form's module made it, and the form. That is a `FormData`, or with a schema (of [Standard Schema](https://standardschema.dev)) what the schema makes of it. The schema is given the `FormData` itself, so it is one that takes a form. A form that it finds something wrong with does not reach the function.
- **What it returns** is the form's `data`. `redirect()` sends the browser on. `refused(status, data)` is a form that was not taken: the page has that status and the form has the data as its `error`. What it throws is reported, and is a form that failed with a 500.
- **When it runs**: after the hooks and the before-loads of the layouts above the server form's module, before those of the levels further in, and before the page's loads. So the page that answers is made of what the function left. What the hooks made before it (`ctx.user`) is as it was before it, so a form that changes what a hook reads redirects.
- **What guards it** is the layouts above the server form's module and nothing else, whichever page it is sent from. A form can be sent from a page that is under those layouts, and their hooks and before-loads have run before it. A level further in has not: what it would refuse the page for does not keep the form out. A server form in a page's module is that page's alone, and behind everything that the page is. A module outside the folder of the pages counts as one of that folder itself, so its server forms are behind the root layout alone and can be sent from every page.
- **A form to sign in again**, on a page whose reader is no longer signed in, is therefore a server form outside the folder that asks for a session. The page hears that the session ended (`useRefetch()`, below) and stays, the form is sent from it, and the function runs before the folder's layout refuses the request. It redirects to the page, which is asked for again with the new cookie. With `useForm(signIn, { stay: true })` a wrong password leaves the page as it is as well: without it the page is shown as it came back after the form, which is the folder's refusal.
- **How it is sent.** The form posts to the page's own address with the name in the query (`?_action=...`). Without a script the answer is the page, rendered again, or the redirect. With one, the same form goes to where the page's data is, and the answer is the page's data as it is after the form and what became of the form: one request for both. A document that answered a form has the name taken out of its address once the browser's script runs.
- **`useForm(serverForm, { stay })`** of the renderer gives `props` for the `<form>`, `pending`, `data`, `error` (`{ status, data, issues }`, the last being what the schema found), and `values` (below). What became of a form is known until another page is shown. With `stay` a form that a script sent leaves the page as it is, but for what became of the form, where the page itself is refused or fails after it; a redirect is followed either way.
- **A form from another site** is the app's to refuse: `csrf()` of Bartok, before the pages.
- **What was typed, in a form that was not taken.** A form that a script sent is still on the screen as it was filled in. One that the browser sent by itself comes back as a new document, with empty fields, unless the server form keeps what was typed: `serverForm(schema, fn, { keepValues: true })`, or `keepValues: ["name", "email"]` for those fields alone. Then `useForm()` gives them as `form.values`, to be the fields' first values: `<input name="email" defaultValue={form.values.get("email")} />`, and `form.values.getAll("interest")` for boxes that were ticked. It is the fields of text, never a file, of a form that the schema or the function refused or that failed. Nothing is kept unless the server form says so, since what is kept is written into the document: name the fields where one of them is a password.
- **What is not there yet**: the limits of a form are Bartok's defaults (`parseFormData()`).

## Mutations

A mutation is a function of the server that changes something, and that the browser calls with a value: from an event handler, an effect, a `clientLoad`.

```tsx
import { serverMutation } from "@bartokjs/pages";
import type { Levels } from "../../routes.gen.ts";

const rename = serverMutation(
  Rename,
  async (ctx: Levels["orgs/[org]/layout"]["ctx"], input) => {
    await projects.rename(ctx.params.org, input.id, input.name);
    return { renamed: input.name };
  },
);

export function RenameButton(props: { id: string }) {
  return (
    <button onClick={() => void rename({ id: props.id, name: "Ada" })}>
      Rename
    </button>
  );
}
```

- **Where it is written**: as a server form is, the value of a `const` at the top of a module, exported or not. The plugin finds it there, and a call of `serverMutation()` anywhere else is an error of the build.
- **What the browser is given** is a function that asks the server, and nothing of the function itself: its code, the schema if nothing else uses it, and what only they imported are taken out. What asks is brought only by a module that has a mutation, so an app without one has none of it.
- **What it is called with**: one value, and only with a schema (of [Standard Schema](https://standardschema.dev)). The call takes what the schema takes, and the function is given what the schema made of it. Without a schema the call takes nothing and the function is given the context alone: what comes over the network has no type before something has checked it. The value is written with devalue both ways, as a page's data is, so a `Date`, a `Map` and a `Set` arrive as they left.
- **What it gives** is what the function returns, as the value of the promise. Anything else rejects the call with a `ServerCallError`: `status`, and `data` (what the function refused with, `refused(status, data)`, or the name and the details of an error with a name, `fail()`), `issues` (what the schema found), or `redirect`. A call that nothing answered has the status 0, and what kept it as its `cause`. What the function throws is reported on the server, and is a 500.
- **What guards it** is the layouts above its module and nothing else, whichever page calls it: their hooks and before-loads run before it, and its context is what they left (a layout's `ctx` in `Levels` is its type). A mutation in a page's module is behind everything that the page is, and a module outside the folder of the pages counts as one of that folder itself.
- **Where it is**: at an address of its own, `/_app/fn`, then the path that the pages under those layouts share, then its name (made of the module's path and the variable's name, and saying neither). A mutation behind `orgs/[org]/layout.tsx` is at `/_app/fn/orgs/{org}/<name>`, so the layouts' hooks have `ctx.params.org` as for a page.
- **Its parameters are those of the page that is shown.** So a mutation under a folder with a parameter is called from a page under that folder: one that is behind the same layouts. From any other page the call is rejected before anything is asked, a page of another folder with a parameter of the same name too (`teams/[org]` is not `orgs/[org]`). A mutation with no parameter above it is called from anywhere.
- **From anywhere else, `at()` says the page**: `rename.at("/orgs/acme")(input)` calls it for the page at that address, which is one under the mutation's folder (anything else is rejected, again before anything is asked). The address is read as a link of the page that is shown is, so `"../other"` is one too.
- **Nothing of the page's query string is sent.** What is before the function sees the path's parameters and no `?tab=2`: a query string changes with what a reader does on a page, and a query would have another address for each. A hook or a before-load that reads one (an invitation, a preview) is given it by `at()`: the query string of its address goes with the call, `rename.at("/orgs/acme?invite=…")(input)`.
- **A redirect**, from a layout whose reader is no longer signed in or from the function itself, sends the browser there as a navigation, and rejects the call. With `rename(input, { stay: true })` the browser stays, and the error says where the redirect was to. `signal` in the same place ends the request.
- **The page's data is not asked for again by itself.** `await refetch()` of `useRefetch()` does that, after a mutation that changed what the page shows.
- **On the server it is not called**: it throws. What the server needs of it too (a load that reads what the mutation writes) is a function of the app's own that both call.
- **A request from another site** is the app's to refuse: `csrf()` of Bartok, before the pages. A body that is not sent as `application/json` is not read, which a form of another site cannot say that it sends.
- **What is not there yet**: a typed refusal (the `data` of a `ServerCallError` is `unknown`); and a limit of one's own for what is sent (1 MiB).

## Queries

A query is a function of the server that reads something, and that the browser calls with a value. It is written, guarded and called as a mutation is, and rejected in the same way:

```ts
import { serverQuery } from "@bartokjs/pages";

const search = serverQuery(
  Search,
  (ctx: Levels["orgs/[org]/layout"]["ctx"], input) =>
    projects.search(ctx.params.org, input.text),
);

// In the browser:
const found = await search({ text });
```

What differs is how the server is asked:

- **With a GET, at an address that is one for what it is called with**: the mutation's address, then a name for the value, then the value itself in the query string. `/_app/fn/orgs/acme/<name>/<key>.json?_input=<the value>`. So an answer can be kept by a cache, and it can be a file: a host of files does not look at the query string, and gives what is at the path.
- **The key** is made of the value as devalue wrote it: 14 letters of one case and digits, whatever the value is and however long, so it is a name for a file anywhere. The server does not read it. Two values with their keys in another order (`{ a, b }` and `{ b, a }`) have different keys, and are the same call only where the same code made both, which is how a page calls.
- **Called with nothing**, a query has one address, without a query string.
- **Called for an address with a query string** (`search.at("/orgs/acme?invite=…")`), it has that after its own, and so an address of its own for each: `…/<key>.json?_input=<the value>&invite=…`. `_input` is the query's, and an address with one is refused.
- **What would make an address of more than 2000 characters is posted** to the same path, with the value as the body. Such a call cannot be kept by a cache, or be a file.
- **So a query changes nothing**: it may be asked again, by a cache or by somebody who has its address, or not at all.
- **On the server it is not called**, as a mutation is not: a load of the server calls the app's own function that the query calls too. A load of the browser can call the query (`clientLoad`), with the server's data where it is already there: `(c) => c.served ?? search({ text: "" })`.
- **Where it cannot be**: in the module of a page whose path has a rest (`[...rest].page.tsx`), since nothing but fixed text can follow the rest of a path. That is an error of the build, and a module of its own beside the page is behind the page's layouts.
- **What is not there yet**: headers for the answer (how long a cache may keep it); a cache in the browser, which is the app's to bring (a library for queries takes these functions as they are: see below); and calls from the server, which wait for a request that the app makes to itself.

## With a library for queries

A mutation and a query are functions that return promises, so a library that keeps answers in the browser takes them as what it asks. [TanStack Query](https://tanstack.com/query) is the one that this is tested with (`tests/pages/src/routes/query`: on every platform of those tests, with React and with Preact). Its client is made in a layout, around the pages that use it:

```tsx
// src/routes/(app)/layout.tsx
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

export default function AppLayout(props: { children: ReactNode }) {
  // Made with the component: on the server each request has its own, and
  // in the browser it stays while the reader goes from page to page.
  const [client] = useState(
    () =>
      new QueryClient({ defaultOptions: { queries: { staleTime: 60_000 } } }),
  );

  return (
    <QueryClientProvider client={client}>{props.children}</QueryClientProvider>
  );
}
```

```tsx
// src/routes/(app)/projects.page.tsx
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { addProject, listProjects, projectsOf } from "./projects.ts";

// The server renders the page with the projects, by the app's own function.
export function serverLoad(ctx: Level["ctx"]) {
  return { projects: projectsOf(ctx) };
}

export default function ProjectsPage(props: Level["props"]) {
  const client = useQueryClient();
  const list = useQuery({
    queryKey: ["projects"],
    queryFn: ({ signal }) => listProjects(undefined, { signal }),
    initialData: props.projects,
  });
  const add = useMutation({
    mutationFn: (name: string) => addProject({ name }),
    onSuccess: () => client.invalidateQueries({ queryKey: ["projects"] }),
  });
  // …
}
```

- **A function of the server is called in a function of the library's, and not given as one.** The library calls what it is given with arguments of its own, which are not what the server's function takes, and the types refuse it (`queryFn: listProjects`, `mutationFn: addProject`). The signal that the library gives a query is passed on as the call's, so a query that nobody waits for any more ends its request.
- **The server renders with its own data, and the browser's client begins with it.** Either as above, where what a `serverLoad` gave is the query's `initialData`. Or in the library's own way: the `serverLoad` fills a client of its own (`await client.query({ queryKey, queryFn: () => projectsOf(ctx) })`) and returns `dehydrate(client)`, which is a page's data like any other, and the page gives it to a `<HydrationBoundary state={props.state}>` around what uses the queries. Either way the browser asks nothing when it takes the page over, for as long as the data is not stale. That is the library's `staleTime`, which is nothing unless it is said: then the browser asks at once.
- **Nothing is asked on the server.** A `useQuery` asks in the browser alone. A `useSuspenseQuery` asks while it is rendered, on the server too, and a function of the server is not called there (it throws). So on a page that the server renders it is for a query that the page's `serverLoad` has put into the client, in the library's way above: it then has its data and asks nothing. On a page that the browser renders (`mode: "client"`) it works as it does anywhere.
- **On Fastly Compute the app brings an `AbortController`**: the library makes one for a query that it runs, in a `serverLoad` that fills a client too, and Fastly's runtime has none (`@fastly/js-compute` 4.4). A polyfill that the service's entry imports before anything else is enough (`import "abortcontroller-polyfill/dist/abortcontroller-polyfill-only"`, which is what the tests have). It ends no request of the platform's, whose `fetch` takes no signal: it is there so that code which is written for anywhere runs.
- **What a call is rejected with is the library's error**: a `ServerCallError`, with the status, the data that the function refused with, and what a schema found wrong (`mutation.error.issues`). A redirect before the function (a layout whose reader is no longer signed in) sends the browser there, as for any call, unless the call says `stay`.
- **A key is the app's to write**, as the library has it. What a query was called with belongs in it (`["found", word]`).
- **With Preact** the library is one that is written for React: see the readme of `@bartokjs/preact` for how it is given Preact (`"react": "npm:@preact/compat"` in `package.json`).

## A page's data, asked for again

A page has the data that its loads gave when it was shown. `useRefetch()` of the renderer asks for it again, without a navigation:

```tsx
import { useRefetch } from "@bartokjs/react";

export default function Inbox(props: Levels["inbox.page"]["props"]) {
  const { refetch, refetching, error } = useRefetch({
    interval: 30_000,
    onFocus: true,
    stay: true,
  });

  return (
    <main>
      <Messages messages={props.messages} />
      <button onClick={() => void refetch()} disabled={refetching}>
        Refresh
      </button>
      {error?.status === 401 && <LoginDialog onDone={() => void refetch()} />}
    </main>
  );
}
```

- **What is asked for** is all of the page, every level's data, in one request to where the page's data is: what a navigation to the page asks. The hooks and the loads of every level run for it, so a page that asks every few seconds costs its layouts' loads too. There are no keys and nothing is kept: a part of a page that should be asked for by itself is not this.
- **`refetch()`** asks now, after something that the page knows has changed its data (a call of the API). It resolves to the `error` below, or to nothing (for data, and when something else is shown in the page's place).
- **By itself**, when the options say so: `interval` (milliseconds after the data came; it rests while nobody sees the document, and asks at once when somebody does after that long), `onFocus` (the tab or the window is looked at again) and `onReconnect` (the network is back), the last two only for data that is older than `minAge` (a second, unless said). Without options nothing is asked by itself.
- **It is the page's and not the component's**: every component that calls the hook has the same state, one request is on its way at a time, and the shortest interval counts.
- **What comes in the place of data** is what a navigation to the page would show: a redirect is followed, and a level that refused or failed has its boundary. A guard that sends a reader without a session to the page to sign in does so here as well.
- **`stay: true`** keeps the page instead: only data takes the place of data. Whatever else comes leaves the page as it is, with what the reader typed into it, and `error` says what came: `status` (of a level that refused or failed, of a redirect, or of an answer that is no data), `data` (what a level refused with) and `redirect` (where the server sent the browser, which did not go). What to do is the component's: a dialog over the page to sign in again, as above. It is the page's too: it counts for whoever asks, while a component that says so is there.
- **An answer that is nothing of the pages**, or none at all (the network is gone), leaves the page as it is either way, with the status in `error` (0 when nothing came). Nothing is loaded in full by this. `error` is nothing again once data comes or another page is shown.
- **What became of a form** stays known after it.
- A page with nothing of the server has nothing to ask for.

## Files of one side alone

A file of the app's source with `.server.` in its name is the server's alone, and one with `.client.` in its name is the browser's alone:

```ts
// src/lib/projects.server.ts
import { db } from "./db.server.ts";

export function projectsOf(org: string) {
  return db.projects.where({ org });
}
```

- **The other side is given the file's names and nothing of it.** Every export of `projects.server.ts` is `undefined` in the browser, whatever imports the file there, and what the file has and imports (the database, its password) is in no file that is built for the browser, nor sent by Vite's development server. A `*.client.*` file is the same for the server: nothing of it is run or built there, so it may use `window` at its top, and import what only a browser can load.
- **It is not checked that the names are not used.** A component that calls `projectsOf()` in the browser calls `undefined`, and TypeScript says nothing: the file is the same to it on both sides. What this sees to is that nothing of the server reaches a browser because an import was left somewhere, which `serverLoad` being taken out of a page does not see to by itself: a module that is no page keeps all of what it has.
- **A mutation, a query and a server form are what they are in any module**: in a `*.server.*` file too, the browser has what asks the server for them. So a file can hold the app's own function, which a `serverLoad` calls, beside the query that the browser calls.
- **Only the app's own source**: a script under `src` (`source` of `routes()`), and never a file of a package, where such a name may mean anything. A folder's name says nothing either (`src/routes/client/` is a path of pages): the file's own name does.
- **Not a page or a layout**: what is the server's of those is said by their exports.
- **`export * from` is refused in such a file**: the other side is given the names, which have to be written there.
- **Exceptions and other names** are said to `routes()`, each side with patterns as Vite has them (from Vite's root, where they do not begin with `**`):

```ts
routes({
  // A file that is for both sides, whatever its name says.
  serverOnly: { exclude: "src/lib/shared.server.ts" },
  // A folder as well as the names. `false` turns it off.
  clientOnly: { include: ["**/*.client.*", "src/widgets/**"] },
});
```

## What the pages have of the app's addresses

Two things are the pages' own, and everything else is the app's to name:

- **Paths under `/_app`.**
  - `/_app/data<the page's path>/data.json`: a page's data, which the browser asks for on its way to the page, with the page's query string. `/orgs/acme?tab=2` has it at `/_app/data/orgs/acme/data.json?tab=2`. A hook that goes by the path asks `pagePathOf(ctx.request)`, which is the page's path for both.
  - `/_app/fn/…`: the mutations and the queries, each under the path that the pages behind its layouts share.
- **Query parameters whose names begin with an underscore.**
  - `_action`, on a page's own address and on that of its data: the name of the server form that is sent there. It is taken out of the address that the reader is left at.
  - `_input`, on the address of a query: what the query is called with, as devalue wrote it.

More of either may come, so an app has no page under `/_app` and no query parameter of its own that begins with an underscore.

## What is in `src/`

- `pages.ts`: `page({ pattern, id, renderer, layouts, page, chain })`, a plugin with the route of a page and the route of its data, at `/_app/data<path>/data.json`. A request for either goes through the hooks and the before-loads of the page's levels (its layouts from the outside in, then the page), and then the loads of all levels run together. A page is rendered inside its layouts, each with its own data and that of the levels outside it. Where a level refuses or throws, the nearest `Boundary` from there outward is rendered in its place, inside the layouts that did load.
- `outcome.ts`: what a load and a before-load return besides data: `loaded(props, { common, status, headers })`, `redirect(to)`, `refused(status, data)`, and Bartok's `NO_MATCH` and `rewrite()`. Or a response, with the meaning it has from a hook (see `serverHooks` below).
- `payload.ts`: what the server tells the browser of a page, in a script in the document and as the data route's answer, written with [devalue](https://github.com/sveltejs/devalue): the build (`pages`, which is also how the answer is told from anything else that may come in its place), the page that was rendered (`route`) and its parameters, the data of each level, the common part, and a failure if a level had one. And what both sides make of it (`propsAt`).
- `plan.ts`: a page as a list of parts, from the modules and a payload: each layout's component and then the page's, from the outside in, each with its props. Where a level failed, the nearest `Boundary` is the last part. `thrownAt()` says which level's failure a part is that threw while it was rendered. It knows no UI library: the server and the browser both make the list, and hand it to a renderer. `headOf()` is beside it, and goes by the same rule: what the levels that are shown say of the head (`head`), from the outside in, and what goes with the boundary that is shown (`boundaryHead`).
- `renderer.ts`: what stands between the pages and a UI library. On the server `{ Boundary, render(parts, { navigation }, { stream }, scripts) }`, which gives a string or a stream; in the browser `{ Boundary, mount(element, source, { navigation }, rendered) }`, which takes over what the server rendered into the element (or renders into it, where `rendered` is `false`: the element is empty then, for a page that is the browser's to render) and follows the source (the parts now, a way to hear of a change, `url(parts)` for the URL of the page that they are of, `committed(parts)` to call when they are on the screen, and `failed(parts, index, error)` to call when one of them threw while it was rendered, after which the source shows the boundary for it) in whatever way its library does. So a renderer catches what each part throws by itself, with its library's own means. Its hook for the location gives a component the URL of its own page (`locationOf(location, source.url(parts))`): the navigation's `current` is the page on the screen, which a page is not yet while it is rendered for the first time, and its `pending` is that very page then, which to itself is not on its way. The navigation is for the renderer's own hooks and links to reach. `Boundary` is the plain one, for a failure where the app has none. A renderer has nothing to do with the document's head. What it throws before it gives what it rendered fails a level of the page, and it is asked again then, with other parts (a boundary in the place of the page, or of a layout); so it says nothing of that error itself. One that gives a stream gives it when what may fail the page has been rendered (the status is sent then), and has it cancelled with an `AbortError` when the reader of the page leaves. The third argument is the context's `renderOptions`, as it is, or `{}`. Where its `stream` is `false` the page may not be sent bit by bit: a renderer waits for all of it then, and a stream that it gives all the same is read to its end before anything is sent. `scripts.take()` gives the modules that the page runs in the browser and makes them the renderer's to write: one that gives a stream has them run when the first part of it is in the browser, so that part is taken over while the rest is on its way. Left alone, they are tags at the end of the document.
- `document.ts`: the HTML document around a page: what was rendered, the payload, and what `assets.ts` made of the page's levels. When the renderer gave a stream the document is one too, with the data before the root and not after it, for what takes the page over meanwhile: what is before the root is sent at once, and the rest when the stream ends. Its head has what the page's components said of it (`head.ts`), then a mark, then the assets.
- `head.ts`: the head of a page, with no UI library and no DOM. What the levels say (`head`, in the shape of Rakkas's `useHead`) is made one list: a tag with a key takes the place of the earlier tag of that key (the title, a `<meta>` with a `name`, the canonical link and the named ones of Open Graph have one by themselves, any tag can be given one), `null` or `{ key, remove: true }` takes one away, and tags without a key are all there, those that are written the same being one (two levels that ask for one stylesheet). The inner level's call is over the outer's. The tags are sorted by what they are, so that a page shows soonest. Nothing is there unless said but the charset and the viewport: no title and no `lang`. There is no `<base>` (the navigation has it). The class of `<html>` and of `<body>` is not an attribute here but names (`htmlClassNames: { app: true, wide: false }`): the names of all levels are there together, `false` takes away one that a level further out gave, and `class` among `htmlAttributes` is a type error and is left out. The head is made of the page's data alone, so the server writes it before anything is rendered (a stream has all of it), and it is not in the payload: the browser makes it again from the same data (`createHead(host).show(calls)`), when a page is on the screen and before a navigation counts as over. After the head's tags the document has `<meta name="bartok-pages-head-end">`: the browser takes the elements before it that are tags the levels say (by key, or by being the same), and changes only those and what it adds, so a stylesheet that stays is never made again and what somebody else put in the head is left alone. So are the attributes of `<html>` and `<body>` that no level names, and the names in their classes that no level gave: a script that sets `dark` on `<html>` before the first paint keeps its name. There is no hook: what a component deep in a page, or the state of the browser, would say of the head has no way into it yet.
- `assets.ts`: what a page needs in its document beside what was rendered. The server learns it by importing: `import("./routes/layout.tsx?assets")` is a module that the plugin answers (`vite/assets.ts`), with the scripts, the modules to fetch early, the style sheets, and in development the styles to write into the document. `page({ assets })` takes one such import for the entry of the browser and one for each level, imports them when a page is asked for (not for its data), and `renderAssets()` writes each thing once, in the order of the levels. `assetsFromManifest()` is what a built answer is made with.
- `client.ts`: the browser's side, without a renderer and without the DOM. `createClient({ routes, find, origin, reload })` takes the page that the server rendered (`adopt`), or finds the page of a document that has no payload as a navigation to its address would (`begin`, for a page that the browser renders), and puts the page of a URL together (`load`): the modules, and at the same time the data if a level of the page needs the server. A redirect is followed; when the answer names another page than the path's first (a level declined or rewrote), that one's modules are taken. Whatever it cannot do itself is loaded in full (`reload`): a path that no page has, an answer that is not a payload or is another build's, a request or an import that fails. `prepare()` is `load` that says so in its answer and loads nothing, for the navigation to decide. `prefetch(url, data)` imports a page's modules early, and with `data` asks for its data and keeps it for the next `prepare` of that URL: one URL's, once, for ten seconds. Wherever a page is put together, the loads of the browser (`clientLoad`) of its levels run, beside the request for the server's data (`loading()`), and their data takes the place of the server's in the payload that the page is shown with. For the page that the server rendered they run when the browser's entry says that the page is taken over (`complete()`).
- `navigation.ts`: going from page to page without loading a document, with no renderer and no DOM (a `Host` is what it needs of a browser). `navigate(to, { replace, scroll })` changes the address at once and shows the page when it is ready; in between, `location()` has it as `pending`, and the document's `<base>` is still the address of the page that is shown, so what is relative there goes where it says. Each entry of the history has a name, under which its scroll is kept for as long as the tab (`sessionStorage`): a page that is come back to, or loaded again, is where it was left, and a new one is at its top or at its fragment, with the focus where a new document has it, and its title is said to a screen reader (a region of the document that is read out, `#bartok-pages-announcer`, outside the root; a page without a title is said by its path). `scroll: false` leaves all of that alone, for what is one page to its reader. A fragment of the page that is shown asks for nothing. What is no page of the app is loaded in full. `block(held)` holds every navigation to another page back and tells `held`, with what lets it go on; for back and forward, where the browser has gone already, the address is put back by as many entries as it went. `stillNavigation(url)` is what the server renders with.
- `link.ts`: what a link does, without a renderer: `followed(event)` says whether a click is the app's (a plain one, on a link without `target`, `download` or `rel="external"`), `follow()` navigates for it, and `watchLink(element, when, run)` says when it is time to ask for a link's page early (`"eager"`, `"viewport"`, `"idle"`, `"hover"`, `"tap"`, `"never"`). For links that nobody rendered as links of the app (HTML from a CMS or from Markdown), one listener on what contains them does the same: `followIn(event, navigation)` follows a click on a link inside the element that listens, by a link's own rules, and leaves alone what a link of the app inside has followed already, and `watchLinks(element, when, run)` asks early for the page of each link that is pointed at or touched (`"hover"`, `"tap"`, `"never"`: what a listener on the container can tell). A renderer's `LinkContainer` is a `<div>` with these two attached.
- `browser.ts`: the client in a document. `start({ routes, find, renderer })` reads the payload (or has the client find the page, where the document has none), has the renderer take over the root element once (or render into it, where it is empty), and gives it the parts of whatever the client shows after that, with the navigation, the forms and the asking again. When the renderer says that a page is on the screen, the head is made what the page's levels say. `browserHost()` is the window as the navigation needs it, and `browserHeadHost()` the document's head as the head does. In development a page without a title is warned of once, in the console.
- `hot.ts`: for development alone, how an edited export of a level that is no component (`common`, `head`, `boundaryHead`) gets to the page that is shown. A refresh of components (React's, Preact's) takes the edited module in the place of the old one and tells nobody who imported it, so the pages would go on reading the old export. `routes()` therefore adds a few lines to every level's module in Vite's development server, for the browser: the module says which one it is (an export, `__bartokPagesModule`) and gives its next self to the client, which keeps the components it has, takes the exports that are no components from the new module, says the head again, and if what the data is made with (`common`) changed puts the page together again (with its data, where the server gives any) and shows it, without loading the document. The same lines tell the client of any edit that Vite brought to the document, which loads the document again if a boundary stands for something that threw in the browser: the edit may have been its cure, and a refresh of components would not bring the page back. `hotExportsOf(id)` tells a renderer which exports of a module its refresh is to leave alone: React's gives a module up for an export that is no component, and is told with it.
- `thrown.ts`: for development alone, what the browser is told of something that was thrown on the server (`thrownOf(error)`: the message and the stack with those of its causes, and nothing unless the plugin for the routes said that this is Vite's development server, `import.meta.env.BARTOK_PAGES_DEV`), and how the browser shows it (`showThrown()`: the element that Vite's client defines for its overlay). It is carried by what says a failure: `failure.thrown` of a page's payload, `thrown` of a form's result and of a call's answer.
- `refetch.ts`: asking for the data of the page that is shown again, with no renderer and no DOM (a `RefetchHost` is what it needs of a browser, and `browserRefetchHost()` of `browser.ts` is one). The request and what is made of its answer are the client's (`Client.refetch(stay)`, which shows what came or leaves the page as it is); here is whether the page stays (while something that watches says so) and where a redirect goes otherwise (`go`), when to ask (`watch(options)`, for an interval, the document looked at again, the network back), one request at a time, and the state that a renderer's hook reads (`{ refetching, error }`). A renderer reaches it as `reach.refetch`.
- `form.ts`: what a server form is to both sides, with no renderer and no Bartok: its name (`ServerForm`), what became of a form that was sent (`FormResult`, which is in the payload), what a renderer's hook reaches (`Forms`), the address that a form posts to (`actionOf(url, id)`, the page's own with `_action` in its query), and what a form that was not taken is given back of its fields (`FormResult.values`, read by name through `formValues()`).
- `call.ts`: what a function of the server that the browser calls is to both sides, with no renderer and no Bartok: where it is (`callPattern(prefix, id)` for the route, `callPath(prefix, id, params)` for a page with those parameters), what the server answers with (`CallPayload`), what a call is rejected with (`ServerCallError`), and the browser's halves, `mutation(id, prefix, under)` and `query(id, prefix, under)`, which the plugin puts in the place of `serverMutation()` and `serverQuery()`. `under` is there where the path has a parameter: the pages that the function is behind, each by its place among the browser's routes, which is how a call knows that the page that is shown (or the one that `at()` says, found with the routes' finder) is one that the parameter can be taken from. A query's address ends with `callKey()` of the value as devalue wrote it (a hash of 64 bits, written with 14 letters and digits: the same code in a browser and wherever files are written for one), and has the value in its query string (`_input`), unless that makes it longer than 2000 characters, which is posted. Both ask through what `setCaller()` was given, which `start()` gives it: the parameters, the place among the routes and the address of the page that is shown, the finder of the routes, and where a redirect goes.
- `server-call.ts`: `serverMutation(schema?, fn)` and `serverQuery(schema?, fn)`, and `called()`, which runs one for a request: imports its module, reads what was sent where there is a schema (devalue, as JSON, 1 MiB at most, or from the query string of a GET), checks it, runs the function and says what became of it. The routes are `mutations({ prefix, chain, load })` and `queries({ prefix, chain, load })` of `pages.ts`, one for each mutation and two for each query (a GET and a POST, at the path that ends with the key), behind the chain of the layouts above its module: what stops a request in that chain (a before-load that refuses or redirects, an error with a name from a hook) is told to the browser in the answer's body, as a data route tells it.
- `server-form.ts`: `serverForm(schema?, fn, { keepValues }?)`, and what `page()` runs for a POST: `forms(table, levels)` is the server forms that a page's forms can be sent to (what imports each one's module, by its name) and the level of the page before which each runs, `readForm()` reads the form of a request as `parseFormData()` of Bartok does, and `submit()` finds the server form that the request names, has the form read, checks it with the schema, runs the function, and says what became of it. For a document (not for a form that a script sent) a form that was not taken has the fields of text that its server form keeps. A page with `forms` has a route for a POST at its own path and one at the path of its data, with the page's own chain: the levels of that chain run the form when they come to its level (`entering()`, `first()`, `further()` in `pages.ts`), or the route does at its end.
- `index.ts`: what a page, a layout and the server's written routes import. `entry-client.ts` is what the browser's entry imports (`@bartokjs/pages/client`), and `entry-renderer.ts` what a renderer does (`@bartokjs/pages/renderer`).

### `src/vite/`: the plugins

`pnpm build` comes before their tests: `routes.ts` imports Bartok's route compiler as it was built. The tests run the plugins in a Vite of their own, and Preact's renderer is what their pages are rendered with: it is the source beside this package, by `paths` in `tsconfig.json` and aliases in `vitest.config.ts`.

- `routes.ts`: `routes()` collects the pages that plugins give and writes two files from them, when Vite starts and again when the pages change. Both are real and committed, so the type checker reads them without Vite having run. An export that a page or a layout does not have (`loader`) fails a build. A plugin for Vite gives pages with `api.bartokPages`: `routes(config)`, `watch(changed, server)` and `routesResolved(all)`. And a renderer, as `api.bartokPages.renderer`: `{ name, server, browser, preamble }`, the two modules as paths of files or as what a package is imported by, and when the library's tools need one, a module that the browser's file imports before anything else (React's fast refresh has one). A page may name its renderer (`renderer: "preact"` on what `routes()` returns); without a name it has the only one there is. The server's file imports each page's renderer and gives it to `page()`, so pages of different renderers are possible there, as long as the pages of a layout share one. The browser's file exports one for all the pages, and refuses more than one for now.
  - `src/routes.gen.ts`, for the server: the chain of each level, the routes as a plugin (`pages`), and `Levels`, the types of what each page and layout is given (`Levels["todo/(todo).page"]["props"]`).
  - `src/routes.client.gen.ts`, for the browser: what imports each page and its layouts, whether the server has to be asked for the page (a level has hooks, a before-load or a load), and `find`, which finds the page of a path. `find` is the code that Bartok's route compiler generates for the patterns, written out, so the browser matches as the server does and nothing is made from a string there. A page is at the place in `routes` that the server's file gives it as its `id`.
  - It also takes `serverHooks`, `serverBeforeLoad` and `serverLoad` out of the pages and the layouts in the client's build, with what only they used (and, the other way, `default` and `Boundary` out of the server's module of a level whose pages are all the browser's to render, where it leaves `Boundary` as `null`: that a level has one is read for the head of a page that failed), and names the build: `import.meta.env.BARTOK_PAGES_BUILD_ID`, from the option `buildId` or the environment variable of that name, made up otherwise, and `"dev"` in development.
  - It brings `assets()` with it, and has the server's file import the assets of the browser's entry (the option `clientEntry`, `src/entry.client.tsx` unless said) and of every level. `clientEntry: false` is for pages of the server alone: no script and no style.
- `assets.ts`: `assets({ clientEntry, runtime })` answers the imports that end in `?assets`. In development with the CSS that the module reaches through what it imports at its top (each module is transformed on the way, and the list is made again when one of them changes), each as `{ id, css }`: the id that Vite's client knows the module by, and an import of its text (`?inline`). A page has them as `<style data-vite-dev-id>`, which Vite's client takes over, so nothing flashes and nothing is there twice. The entry also has Vite's client and itself as scripts. In a build the answer is the module's part of the client's manifest: the plugin builds the server and then the client (`buildApp`), and writes the manifest beside the server's files (`bartok-pages-client-manifest.js`), where the server's import of it was pointed. What a module imports only when it wants to (`import()`) is left out in both.
- `server-forms.ts`: server forms, mutations and queries, for `routes()`. `findServerForms()` finds them in the code of a module (a `const` at its top whose value is a call of `serverForm`, of `serverMutation` or of `serverQuery`, as imported from the runtime), each as what it is (`kind`), `formId(file, name, kind)` names one, and a scanner finds those of every module under `source` (`src`, unless told otherwise) for the written routes, which give each page the ones that it is under the layouts of. Two plugins of `routes()` change a module that has any: for the server each is given its name and the module exports them by name (`__bartokPagesForms`); for the browser a form is `{ id }` and a mutation or a query is `mutation(id, prefix, under)` or `query(id, prefix, under)`, imported from the client's entry, and what made them is put into one export that `removeExports` then takes away, with what only they used. The written routes of the server have the mutations and the queries after the pages, one `mutations()` or `queries()` for those of a kind behind the same layouts; `placeOfCall()` of `routes.ts` says which layouts those are, what path they share and, where that has a parameter, which pages are behind them, for the routes and for the browser's copy of the module alike. In development that copy is made again when the pages change so that the path or those pages are others (a page that comes before one of them moves its place).
- `fs-routes.ts`: `fsRoutes({ dir, renderer, mode })`, the pages of `src/routes` by the names of their files, given through `api.bartokPages` like any other plugin's. `*.page.*` is a page and `layout.*` or `*.layout.*` a layout of its folder and the folders inside; `[id]` is a parameter, `[...rest]` the rest of the path, a name in parentheses is not in the path, and two dashes in a name are a slash in it (`patternOf()`, which also brings a name to Unicode's composed form).
- `fixture/`: pages with hooks and before-loads at several levels, and the two files that are written for them. The tests check that they are what the generator writes (`vitest -u` writes them again) and ask the server's routes for pages; the type checker reads the server's with the pages, and `types.ts` there says what each level has and has not. The client's tests (`src/client.test.ts`) run the client against those routes, and compare what it would render with what the server rendered.
- `module-id.ts` (**used by nothing**: the written routes know each module's path already): `moduleId({ include, exclude })` gives a module the export `$moduleId`, on the server alone: its path from Vite's root, which is its key in the manifest of the client's build and, after a slash, its URL in development.
- `sides.ts`: the files that are one side's alone, for `routes()`. `sideFilter()` says of a file whether it is one (a script of the source, by its name and the app's patterns), `exportedNames()` gives the names that a module exports, and `namesAlone()` writes a module that has them and nothing else. `routes()` gives that to the other side in the place of the file (a plugin of its own, before the one of the server forms), and for a file of the server's in the browser `serverOnlyForBrowser()` of `server-forms.ts` writes it, with what asks the server for each mutation and query of the file.
- `remove-exports.ts` (used by `routes()`): `removeExports({ include, exclude, remove })`, or with `keep` for all but those, takes exports out of a module with what only they used (imports, functions, variables). Which environment it is for is said where it is used: `{ ...removeExports(…), applyToEnvironment: (environment) => environment.name === "client" }`. It reads the code with Vite's own parser (Oxc) and tells names apart with `eslint-scope`; `removeExportsFrom(code, file, selection)` is the same without Vite.

## License and credits

MIT license.

- [Fatih Aygün](https://github.com/cyco130) and [contributors](https://github.com/bartokjs/bartok/graphs/contributors).
