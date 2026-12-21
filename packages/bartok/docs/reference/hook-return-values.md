# Hook return values

A hook or a handler returns a value or a promise of one. **Anything that has a `then` method is awaited**, as `await` does: a `Promise`, a promise from another realm (for example, one that the platform created and that a function returns unchanged inside a test runner's sandbox), and a thenable that isn't a promise, like a query builder:

```ts
app.derive("users", () => db.select().from(users)); // ctx.users is the rows
```

So an object with a `then` method can't be a context value as it is. If a `derive` has to provide the builder itself, for a handler to add to, wrap the builder in another object: `derive("query", () => ({ builder }))`.

The types require a `Promise` where a hook returns a response or nothing, and the value of a `derive` has the type that its return value resolves to.
