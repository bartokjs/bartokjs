# What a hook may return

A hook or a handler returns a value or a promise of one. **What has a `then` is waited for**, as `await` does: a `Promise`, a promise of another realm (such as one that the platform made and that a function returns as it is inside the sandbox of a test runner), and an object that is no promise and can be waited for, such as the builder of a query:

```ts
app.derive("users", () => db.select().from(users)); // ctx.users is the rows
```

So an object with a `then` cannot be a value of the context as it is. A `derive` that is to give the builder itself, for a handler to add to, gives it inside another object: `derive("query", () => ({ builder }))`.

The types ask for a `Promise` where a hook answers with a response or with nothing, and the value of a `derive` has the type of what it resolves to.
