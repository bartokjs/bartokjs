# Deploying a new version

When you deploy a new version of the app, some visitors still have a page of the old version open. The old scripts keep running in that tab until the next full page load, and they send their requests to the new server. This is often called version skew.

Bartok Pages handles a part of it. Every build has an ID, and the browser compares the ID of its page with the one in the server's response:

- **A navigation** that gets data from another build becomes a full page load, so the visitor gets the new version. So does a navigation to a page whose script is no longer on the server.
- **A form** that's submitted to another build runs there, and its redirect is followed. If the form was rejected, the page shows the form's result and keeps what was typed. If it was accepted, the page shows the result and is then loaded again, because the data that came with the response belongs to the new version. A form with `stay: true` doesn't reload the page.
- **A mutation or a query** runs on the new server, and the call gets its result.
- **A refetch** (`useRefetch()`) fails, and the page keeps the data that it has.

The browser learns about the new build from the response, after the server function has already run. So the new version of a server function has to work with calls from the old version of the app.

## Changing a server function

An old tab sends the input that the old code creates, and it reads the result as the old code does. So the new version of the function has to work with both:

- **Input**: Make a new field optional, and keep accepting the fields that you no longer need.
- **Result**: You can add a field, but don't remove or change one that the old code reads.

When the input changes more than that, add a version to it, and keep one function that accepts both versions:

```ts
const ArticleInput = z.union([
  z.object({
    version: z.literal(2),
    title: z.string(),
    tags: z.array(z.string()),
  }),
  // The old version, with the tags in a single string.
  z.object({ title: z.string(), tags: z.string() }),
]);

export const createArticle = serverMutation(
  ArticleInput,
  async (ctx: Ctx, input) => {
    const tags = "version" in input ? input.tags : input.tags.split(",");
    const article = await articles.create({ title: input.title, tags });
    return { id: article.id };
  },
);
```

If the result has to change too, the function can use the version to return the old result to the old code.

A tab can stay open for weeks, so there's no date that's safe for every visitor. If you log the calls with the old input, you can see when they stop.

## Moving or renaming a server function

The browser calls a server function by its ID, which is derived from the module's path and the variable's name. When you move the module or rename either one, the function gets a new ID, and the calls and the forms of old tabs no longer reach it.

To prevent that, give the function its current ID with the `id` option. The generated routes file (`src/routes.gen.ts`) lists every server function with its ID:

```ts
// `createArticle` of src/articles.ts
"3f9a0c21be": () => import("./articles.ts")…
```

If you've already moved the function, the old ID is in the file's Git diff. Copy it into the function's options:

```ts
export const createArticle = serverMutation(ArticleInput, create, {
  id: "3f9a0c21be",
});
```

You can also give a function an `id` when you first write it, such as `"create-article"`. The ID can have letters, digits, `-`, and `_`, and it must be unique in the app. The browser's code has it, so it isn't a secret. The plugin reads it from the source code, so write it in the call itself, as a string literal.

- **The layouts of the new folder guard the function**, for the calls of old tabs too.
- **An old tab only sends the path parameters that the old folder had.** If the new folder has another one, or if you rename `[org]` to `[team]`, the calls of old tabs are rejected with a 400.
- **A form is submitted to its page's URL**, so the form of an old tab also needs the page to be where it was, and the function to be available on that page.

## Removing a server function

A build leaves out a server function that nothing uses, so the function is gone from the server once the app stops calling it. The `keepUntil` option keeps it for the old tabs:

```ts
export const createArticle = serverMutation(ArticleInput, create, {
  keepUntil: "2027-01-31",
});
```

The date is a reminder: After that day (in UTC), the build and the development server print a warning, and the function stays in the build until you delete it. `serverForm()`, `serverMutation()`, and `serverQuery()` all have the option. Like `id`, it has to be written in the call itself, as a string literal.

If you also move or rename the function, give it its current ID with `id`.

## Pages and files

- **Redirect the old URL when you move a page.** Links from other sites need it too.
- **Keep the old files in `/_app/assets` for a while**, if your host lets you. An old tab can then load the scripts of the pages that it hasn't opened yet. Without them, those navigations become full page loads. The names of the files have a hash of their content, so the files of two builds can be in the same folder.

## The build ID

By default, each build gets a random ID. Set the environment variable `BARTOK_PAGES_BUILD_ID`, or the `buildId` option of `pages()`, when several servers run the same version but are built separately. The commit's hash is a good choice. Otherwise, a navigation that reaches another server than the page came from becomes a full page load. Two versions must never have the same ID, because the browser couldn't tell them apart.

The ID isn't in the client build's files, so a new ID doesn't change their names, and a browser can keep using the ones that it has cached.
