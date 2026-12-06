# GraphQL on Bartok

[GraphQL Yoga](https://the-guild.dev/graphql/yoga-server) mounted in a Bartok app. Yoga's server is a function of the Fetch API, so there is nothing between the two but `mount()`.

```sh
pnpm install
pnpm start
```

Then open http://localhost:3000/graphql for GraphiQL, or ask from a shell:

```sh
curl localhost:3000/graphql \
  -H 'content-type: application/json' -H 'x-user: ada' \
  -d '{"query":"mutation { addNote(text: \"Hello\") { id author } }"}'
```

- `src/schema.ts` is the schema and its resolvers.
- `src/app.ts` mounts Yoga under `/graphql`. What the app's hooks make (`user`, `notes`) is the context of the resolvers.
- A subscription is sent as server-sent events: `subscription { countdown(from: 5) }` in GraphiQL.
