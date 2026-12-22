---
name: wellcrafted-query
description: "Use Result-returning functions with TanStack Query through wellcrafted/query. Use when keying services, choosing query or mutation, running a client operation for a Result, or configuring cache refresh."
---

# Wellcrafted Query

Give Result-returning functions an identity once. Choose how to run them
where you use them.

```ts
import { keyed, mutation, query, runMutation } from 'wellcrafted/query';

const users = keyed(['users'], { get: userService.get, update: userService.update });

const read = query(users.get, { id });
const cached = queryClient.getQueryData(read.queryKey);
const { data, error } = await runMutation(queryClient, mutation(users.update), { id, name });
```

Use `query` for reads TanStack can safely repeat. Use `mutation` for writes,
even when they return the updated record. Both produce native TanStack
options. Pass them to your framework's hooks for reactive state, or to
`runQuery` and `runMutation` for a Result in a handler. A direct call like
`users.update(input)` skips the client, including pending state and refresh.

Use `users.get.key` to match every input by prefix. Use `read.queryKey` for
one typed cache entry. Inputs become part of the key, so keep them stable
and JSON-serializable.

Configure refresh once on the client. A good default is to return
`client.invalidateQueries()` from `MutationCache`'s `onSettled`. A write can
succeed even if its response never arrives. Set defaults by key for a group
or spread the options to change one use.

Reach for `resultQueryOptions` or `resultMutationOptions` when you need a
custom key, more query context than the signal, or a generic or overloaded
signature. See the [examples and migrations](https://github.com/wellcrafted-dev/wellcrafted/blob/main/src/query/README.md).
