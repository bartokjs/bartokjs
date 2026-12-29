# Server forms

A server form is a server function that a `<form>` is submitted to. It works without a script in the browser. When a script runs, the form is submitted without a full page load.

```tsx
import { redirect, serverForm } from "@bartokjs/pages";
import { useForm } from "@bartokjs/react";
import * as z from "zod";

// A schema for the form itself, which becomes an object first.
const NewProject = z
  .instanceof(FormData)
  .transform((form): unknown => Object.fromEntries(form))
  .pipe(z.object({ name: z.string().min(1) }));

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

- **The app must use Bartok's `csrf()` before the pages.** Without it, a form on another site can be submitted to a server form, with the cookies that the visitor's browser has for your site. The server entry in [Setup](setup.md) has it. See [CSRF](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/docs/reference/csrf.md) for what it checks.
- **Where to write it.** A server form is the value of a `const` at the top level of a module, exported or not. The module can be a page, a layout, or a component's own file. The plugin finds it there. A call to `serverForm()` anywhere else (inside a component, or wrapped in your own function) is a build error, because the plugin couldn't give it a name. Don't export one from a page or a layout: A level's exports have fixed names.
- **The browser only receives the form's name.** The function, the schema if nothing else uses it, and the imports that only they used are removed from the browser's copy of the module, as a level's `serverLoad` is. The name is derived from the module's path and the variable's name, and it reveals neither.
- **The function receives** the request's context, as the layouts above the server form's module left it, and the form's data. The form's data is a `FormData`, or with a schema (of any [Standard Schema](https://standardschema.dev) library), the schema's output. The schema is given the `FormData` itself, so it has to be a schema that accepts one. If the schema rejects the form, the function isn't called.
- **A schema for a form** converts the `FormData` into an object, and then validates the object. The Zod schema above does it with `Object.fromEntries()`, which keeps the last value of a field that occurs more than once. Read such a field with `form.getAll("interest")` in the `transform`. An unchecked checkbox isn't in the form at all, so its field is optional in the schema. An app with several forms can do the conversion in one function of its own, which takes the object's schema and returns the form's schema.
- **Its return value** is the form's `data`. `redirect()` redirects the browser. `refused(status, data)` rejects the form: The page has that status, and the form has the data as its `error`. If the function throws, the error is reported, and the form fails with a 500.
- **When it runs**: after the hooks and the before-load functions of the layouts above the server form's module, before those of the inner levels, and before the page's load functions. So the page in the response shows what the function changed.
- **A form that changes something that a hook or a before-load function above it read must redirect.** Those ran before the function, so the page in the response still has the value from before: After a form renames a household, a layout whose hook loaded the household shows the old name. Return `redirect()` to the page's own URL, and the page is requested again.
- **Only the layouts above the server form's module guard it**, whichever page it's submitted from. A form can be submitted from any page under those layouts, and their hooks and before-load functions run before it. An inner level's hooks and before-load functions don't run before it: A condition that makes such a level refuse the page doesn't keep the form out. A server form in a page's module belongs only to that page, and it's behind everything that the page is behind. A module outside the pages folder counts as a module of that folder itself, so its server forms are only behind the root layout, and they can be submitted from every page.
- **In a larger app, keep the server forms in modules next to the pages**, in the folder whose layout guards them: `src/routes/households/[household]/invitations.actions.ts` is behind the layouts of that folder, and its functions have `ctx.params.household`. A file in the pages folder that isn't named as a page or a layout is an ordinary module. A component that several pages share, such as one in `src/components`, imports the form from there, or receives it as a prop when each page has its own. A server form in the component's own file is only behind the root layout.
- **A form for signing in again**, on a page whose visitor is no longer signed in, is therefore a server form outside the folder that requires a session. The page detects that the session ended (`useRefetch()`, see [Refetching a page's data](refetching-a-pages-data.md)) and stays, the form is submitted from it, and the function runs before the folder's layout refuses the request. The function redirects to the page, which is then requested again with the new cookie. With `useForm(signIn, { stay: true })`, a wrong password leaves the page as it is too. Without `stay`, the page is shown as it came back after the form, which is the folder's refusal.
- **How it's submitted.** The form is posted to the page's own URL, with the form's name in the query string (`?_action=...`). Without a script, the response is the page, rendered again, or the redirect. With a script, the same form is posted to the page's data URL, and the response has the page's data as it is after the form, along with the form's result: one request for both. When a document is the response to a form, the name is removed from its URL once the browser's script runs.
- **The renderer's `useForm(serverForm, { stay })`** returns `props` for the `<form>`, `pending`, `data`, `error` (`{ status, data, issues }`, where `issues` is what the schema reported), and `values` (see below). A form's result is available until another page is shown. With `stay`, a form that a script submitted leaves the page as it is, except for the form's result, when the page itself is refused or fails after the form. A redirect is followed either way.
- **The values that were typed into a rejected form.** A form that a script submitted is still on the screen as it was filled in. A form that the browser submitted itself comes back as a new document with empty fields, unless the server form keeps the values: `serverForm(schema, fn, { keepValues: true })`, or `keepValues: ["name", "email"]` for those fields only. `useForm()` then returns them as `form.values`, to use as the fields' initial values: `<input name="email" defaultValue={form.values.get("email")} />`, and `form.values.getAll("interest")` for checkboxes. Only text fields are kept, never a file, and only for a form that the schema or the function rejected, or that failed. Nothing is kept by default, because the kept values are written into the document. Name the fields when one of the form's fields is a password.
- **Not available yet**: A form's limits are Bartok's defaults (`parseFormData()`).
