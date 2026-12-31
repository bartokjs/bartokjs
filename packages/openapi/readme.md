# @bartokjs/openapi

`@bartokjs/openapi` generates an OpenAPI document for a [Bartok](https://github.com/bartokjs/bartokjs) app from what the app's routes declare: their patterns, their schemas, and their responses.

## Install

```sh
npm install bartokjs @bartokjs/openapi
```

## Use

```ts
import { bartok, empty, json, parseJson, schema } from "bartokjs";
import { describe, openapi } from "@bartokjs/openapi";
import { z } from "zod";

const Note = z.object({ id: z.number().int(), title: z.string() });
const NewNote = z.object({ title: z.string().min(1) });

const app = bartok()
  .use(openapi({ info: { title: "Notes", version: "1.0.0" } }))
  .get(
    "/notes/{id}",
    describe({ summary: "A note", tags: ["notes"] }),
    schema({ response: { 200: Note, 404: true } }),
    (ctx) => {
      const note = findNote(ctx.params.id);
      return note ? json(note) : empty({ status: 404 });
    },
  )
  .post(
    "/notes",
    parseJson(NewNote),
    schema({ response: { 201: Note } }),
    (ctx) => json(createNote(ctx.body), { status: 201 }),
  );
```

`GET /openapi.json` answers with the document, in OpenAPI 3.1. It's made once, when the app's handler is created. [An API reference page with Scalar or Swagger UI](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/docs/recipes/an-api-reference-page.md) shows how to serve a page that displays it.

- **Which routes.** The routes that come after `openapi()`, as for a hook. A route for every method (`all`) isn't in the document, and neither is a route for a method that OpenAPI has no operation for.
- **Aliases.** An [alias](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/docs/reference/route-hooks.md#aliases) is an operation at its own path when `openapi()` comes before the plugin that adds it, such as [`localizedRoutes()`](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/docs/reference/localized-routes.md) or a hook that adds `/v2` for every route. It has what its route declares, without the route's `operationId`. When `openapi()` comes after that plugin, the document has the routes only. An alias's own chain can describe it: `describe()` in the `use` option of `alias()` or of `localizedRoutes()` changes the alias's words, and `hidden: false` there lists the alias of a hidden route. Any other route that a route hook adds isn't in the document.
- **Parameters** come from the pattern. A `schema({ params })` gives each one its schema, and a parameter without one is a string. `{+rest}` is written as `{rest}`, because OpenAPI has no parameter that takes a slash.
- **The query** is described when its schema is an object: one parameter for each key.
- **The request body** has the content types that the route's body parser accepts, each with the parser's schema. `parseFormData()` accepts `multipart/form-data` and `application/x-www-form-urlencoded`. [Form schemas](#form-schemas) describes how a form's schema is written.
- **Responses** are the ones that the route declares, with `schema({ response })` and `responses()`. A schema alone is written as the response's `application/json` content. A response that's declared with an object has its content types, its headers, and its description. [Declaring responses](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/docs/reference/declaring-responses.md) describes those.
- **Errors.** A route has a response for each error by name that it can fail with: the errors of Bartok's parsers and plugins, and the errors that a plugin of your own declares with `failsWith()`. The response is the one that the error map's entry declares, or the one that the error map's fallback declares for the error's status. If neither declares a response, the response is empty and has the error's status.
- **Event streams and WebSockets.** `serverSentEvents()` and `webSocket()` return responses without a type, so their routes have no responses in the document until you declare them. Declare an event stream with `responses({ 200: { content: { "text/event-stream": true } } })`. OpenAPI can't describe a WebSocket, and `describe({ hidden: true })` leaves its route out.
- **Words.** `describe({ summary, description, tags, operationId, deprecated, security })` is a chain for one route, or for the routes after it. A later one replaces the fields that it gives. `describe({ hidden: true })` leaves a route out. An `operationId` must be unique in the document: If two operations have the same one, creating the handler throws an error that names both routes.

## Schemas

A schema is written as JSON Schema by its own library, through [Standard JSON Schema](https://standardschema.dev/json-schema), which Zod and ArkType implement. For a schema that its library can't write, pass a function:

```ts
const Since = z.date();

openapi({
  info,
  toJsonSchema: (schema) =>
    schema === Since ? { type: "string", format: "date-time" } : undefined,
});
```

The function is asked first for every schema, and a schema that it returns `undefined` for is left to its library. A schema that neither can write is described without a schema.

A schema is written as its input type: what a client sends, and what a handler passes to `json()`.

If a library throws for a schema that JSON Schema can't express, such as a date, creating the handler throws an error that names the route.

### Zod, Valibot, and ArkType

- **Zod** needs no configuration. A schema with an `id` in its metadata becomes a component. Zod throws for a date.
- **ArkType** needs no configuration. It writes a type from a scope inline at every use, so the document has no components for ArkType's types. It writes a `Date` as an empty schema, which accepts anything.
- **Valibot** schemas don't implement Standard JSON Schema themselves. Either wrap each schema with `toStandardJsonSchema()` from `@valibot/to-json-schema`, or pass that package's `toJsonSchema()` in the option:

```ts
import { toJsonSchema } from "@valibot/to-json-schema";
import * as v from "valibot";

const Tag = v.object({ name: v.string() });

openapi({
  info,
  toJsonSchema: (schema) =>
    schema["~standard"].vendor === "valibot"
      ? toJsonSchema(schema as v.GenericSchema, {
          typeMode: "input",
          definitions: { Tag },
        })
      : undefined,
});
```

`definitions` names the schemas that become components. Valibot throws for a date.

### Form schemas

A form's schema receives a `FormData`, and the document needs the form's fields. So the schema's input type must be one that its library can write as JSON Schema. Zod writes the fields of a schema that's made with `z.preprocess()`:

```ts
const NewLink = z.preprocess(
  (form) => Object.fromEntries(form as FormData),
  z.object({ url: z.url(), icon: z.file().optional() }),
);

app.post("/links", parseFormData(NewLink), ({ body }) => json(body.url));
```

The document has `url` and `icon` as the form's fields, and `icon` is a binary string. Zod can't write a schema that starts with `z.instanceof(FormData)` or `z.custom()`, so creating the handler throws for a route with such a schema. To describe that form, pass `toJsonSchema`, and return the fields for the schema.

### Named schemas become components

A schema that has a name is written once, under the document's `components.schemas`, and every use of it is a `$ref` to that component. In Zod, a schema's name is the `id` in its metadata:

```ts
const Note = z
  .object({ id: z.number().int(), title: z.string() })
  .meta({ id: "Note" });

const app = bartok()
  .use(openapi({ info }))
  .get("/notes", schema({ response: { 200: z.array(Note) } }), listNotes);
```

The response's schema is `{ "type": "array", "items": { "$ref": "#/components/schemas/Note" } }`, and `components.schemas.Note` has the object. A client generator names its types after the components.

`openapi()` doesn't read Zod's metadata. A library writes a named schema under `$defs`, and `openapi()` moves those definitions into the document's components. The same happens to the `$defs` or `definitions` of a schema that your `toJsonSchema` function returns.

- A schema without a name is written inline, at every use.
- A component's name can only have letters, digits, `.`, `-`, and `_`. Creating the handler throws an error for any other name.
- If two different schemas have the same name, creating the handler throws an error that names both routes.
- A recursive schema must have a name. Without a name, its library writes a reference to the schema's own root (`"#"`), which isn't valid inside an OpenAPI document, and creating the handler throws an error.

## Security schemes

Declare the security schemes in the options, and name the schemes that a route requires with `describe({ security })`. A guard's chain can include it, and then every route behind the guard has it:

```ts
import { bartok, chain, empty, responses, text } from "bartokjs";
import { describe, openapi } from "@bartokjs/openapi";

const signedIn = chain()
  .use(describe({ security: [{ bearer: [] }] }))
  .beforeHandler(
    responses({ 401: true }, (ctx) => {
      if (!ctx.request.headers.has("authorization")) {
        return empty({ status: 401 });
      }
    }),
  );

const app = bartok()
  .use(
    openapi({
      info: { title: "Notes", version: "1.0.0" },
      securitySchemes: { bearer: { type: "http", scheme: "bearer" } },
    }),
  )
  .get("/health", () => text("ok"))
  .use(signedIn)
  .get("/me", () => text("me"));
```

`GET /me` has `security: [{ bearer: [] }]` and a 401 response, and `GET /health` has neither.

`security` has the shape of OpenAPI's security requirements: a list of alternatives, each an object with the names of the schemes that it requires together and their scopes. `describe({ security: [] })` on a route behind the guard declares that the route requires no authentication. If a route names a scheme that isn't in `securitySchemes`, creating the handler throws an error that names the route.

## Options

- **`info`** is the document's `info`: a `title` and a `version`, and optionally `summary`, `description`, `termsOfService`, `contact`, and `license`.
- **`servers`** is the document's `servers`.
- **`tags`** is the document's `tags`: each tag's `name` and `description`, in the order that a viewer lists them.
- **`securitySchemes`** is the document's `components.securitySchemes`, by name.
- **`path`** is where the document is served, under the prefix of the place where `openapi()` is used. The default is `/openapi.json`. `false` adds no route.
- **`use`** is a chain for the document's route only, such as a guard: `openapi({ info, use: staffOnly })`. The app's other routes don't run it. A guard that you `use()` before `openapi()` runs for the document's route and for every route after it.
- **`toJsonSchema`** is described above.

## The document without a route

`openapiDocument(routes, options)` returns the document of the routes that a route hook receives, for a script that writes it to a file:

```ts
import { plugin } from "bartokjs";
import { openapiDocument } from "@bartokjs/openapi";

const written = plugin().onRoutesResolved(({ routes }) => {
  writeFileSync(
    "openapi.json",
    JSON.stringify(openapiDocument(routes, options)),
  );
});
```

A schema that several routes use is written once, and the document has the same object in each of those places. Copy a schema before you change it for one operation.

See [the changelog](https://github.com/bartokjs/bartokjs/blob/main/packages/bartokjs/CHANGELOG.md) for each version's changes, with the breaking changes first. Read it before you upgrade. All of Bartok's packages have the same version and one changelog, which the `bartokjs` package includes: `node_modules/bartokjs/CHANGELOG.md` in an app.

## License and credits

MIT license.

- [Fatih Aygün](https://github.com/cyco130) and [contributors](https://github.com/bartokjs/bartokjs/graphs/contributors).
