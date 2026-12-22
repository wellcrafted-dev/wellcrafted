---
"wellcrafted": minor
---

Replace `resultQueries` and `resultMutations` with `keyed`, `query` and `mutation` in `wellcrafted/query`.

`keyed(namespace, functions)` returns the same functions, each with a `key`. Where a function is used says whether it is observed or run:

```ts
const users = keyed(["users"], { get: userService.get, update: userService.update });

createQuery(() => query(users.get, { id })); // key ['users', 'get', [{ id }]]
createMutation(() => mutation(users.update)); // key ['users', 'update']
await users.update({ id, name: "Ada" });      // a plain call, no cache
```

One object now holds a namespace's reads and writes. `query` and `mutation` accept any Result-returning function that carries a `key`, so a client that already knows each call's name can attach it and skip `keyed`.

**Breaking:** `resultQueries`, `resultMutations` and the `ResultQuery` and `ResultMutation` types are removed.

- `users.get(id)` becomes `query(users.get, id)`, and `userWrites.update` becomes `mutation(users.update)`.
- A keyed function takes no input or one, then optional options. Adapt a query with several arguments to one input object.
- An observed function now receives `{ signal }`, TanStack's abort signal, as its second argument.
- A plain call skips the client, so a `MutationCache` rule does not run for it. Run a write through `mutation` when something observes the data it changes.

Query and mutation keys keep their shape. See "Migrating from 0.47" in the query README.
