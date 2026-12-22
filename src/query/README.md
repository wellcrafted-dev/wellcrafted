# wellcrafted/query

Adapters between Result-returning functions and TanStack Query.

Your services return `Result<T, E>`. TanStack Query expects a `queryFn` that resolves with data or throws an error. `wellcrafted/query` converts in both directions:

- `keyed` gives each function a cache key: a namespace, then the function's name. `query` and `mutation` turn a keyed function into native options where it is used.
- `resultQueryOptions` and `resultMutationOptions` turn one Result-returning function into plain TanStack options with a key you write. `Ok` resolves, `Err` throws into TanStack's error channel, and the error type comes from the Result.
- `runQuery` and `runMutation` run either kind of options through a `QueryClient` and hand you a Result again, for workflows and event handlers.

Everything else is TanStack's own: one `MutationCache` rule refreshes reads after every write, you add options by spreading, and you set defaults on the `QueryClient` by key.

```sh
bun add wellcrafted @tanstack/query-core
```

`@tanstack/query-core` is an optional peer dependency (`^5.102.0`). Framework adapters such as `@tanstack/react-query` and `@tanstack/svelte-query` already depend on it.

## Quick start

Name a service's functions once, under one namespace:

```ts
import { keyed } from 'wellcrafted/query';

export const users = keyed(['users'], {
  get: userService.get,
  list: userService.list,
  update: userService.update,
  remove: userService.remove,
});
```

Each entry calls the function you passed and carries a `key`. A plain call still returns its Result. Where you use a function decides the rest: `query` to observe it, `mutation` to run it through the client.

```ts
import { mutation, query, runMutation, runQuery } from 'wellcrafted/query';

// Svelte: import createQuery/createMutation from @tanstack/svelte-query.
const user = createQuery(() => query(users.get, { id: userId }));
const update = createMutation(() => mutation(users.update));
update.mutate({ id: userId, name: 'Ada' });

// React: useQuery(query(users.get, { id: userId })); useMutation(mutation(users.update));

await runQuery(queryClient, query(users.get, { id: userId }));
await runMutation(queryClient, mutation(users.update), { id: userId, name: 'Ada' });

await users.update({ id: userId, name: 'Ada' }); // a plain call: no cache, no client
```

`keyed`, `query` and `mutation` never call a function. Functions may return a Result or a promise of one; no client is captured and the service API does not change.

Nothing marks a function as a read or a write. The same function can be observed in one place and run in another, and the place that uses it says which.

### A plain call skips the client

`await users.update(input)` runs the function and nothing else. The client never sees it, so the `MutationCache` rule below does not refresh what is on screen, and no `isMutating` or devtools entry appears. Run a write through `mutation` whenever something observes the data it changes. Call a function directly when nothing does, such as in a script.

### Keys

| Expression | Value |
| --- | --- |
| `users.get.key` | `['users', 'get']`, the prefix of every input |
| `query(users.get, { id }).queryKey` | `['users', 'get', [{ id }]]`, tagged with the cached data and error types |
| `query(users.list).queryKey` | `['users', 'list', []]` |
| `mutation(users.update).mutationKey` | `['users', 'update']` |

The input stays in one list at the end, so an input never reads as a name: `query(users.get, 'list')` is `['users', 'get', ['list']]`, while `list` under the namespace `['users', 'get']` is `['users', 'get', 'list', []]`. Use the full `.queryKey` for exact cache reads and writes; use a prefix (`users.get.key`, or the namespace itself) for invalidation and defaults.

### Grouping by resource

A namespace can have more than one part. When a feature holds several kinds of data, key each kind under its own namespace and keep them in a plain object. The property names the resource, so each function can be a plain verb:

```ts
export const folder = {
  notes: keyed(['folder', 'notes'], { list: notes.list, set: notes.set, delete: notes.delete }),
  audio: keyed(['folder', 'audio'], { delete: audio.delete }),
};

folder.notes.delete.key; // ['folder', 'notes', 'delete']
const deleteNote = createMutation(() => mutation(folder.notes.delete));
```

The handle adds the noun the function name leaves out. One flat object is still fine when its functions read clearly together.

### Functions keyed elsewhere

`query` and `mutation` take any Result-returning function that carries a `key` of strings. A client that already knows each call's name, such as an RPC client that posts to `/<app>/<action>`, can attach the key itself and skip `keyed`:

```ts
const call = Object.assign((input: Input, options?: { signal?: AbortSignal }) => post(path, input, options), {
  key: [app, action] as const,
});
createQuery(() => query(call, input));
```

## Composing

A keyed function carries identity, and `query` and `mutation` add the Result conversion. Nothing else. Start with one rule for every write, then add behavior where it applies.

### Every write: refresh what is on screen

Give the client one `MutationCache` rule:

```ts
const queryClient = new QueryClient({
  mutationCache: new MutationCache({
    onSettled: (_data, _error, _variables, _rollback, _mutation, { client }) =>
      client.invalidateQueries(),
  }),
});
```

After any write, finished or failed, every query is marked stale. Only the queries something is observing refetch now; the rest refetch when next used, and a query with `staleTime: 'static'` never does. The rule reads nothing from the write's key, so it cannot miss a read in another namespace or depend on how keys are built. Returning the promise keeps the write pending until what is on screen is fresh. The `MutationCache` runs it in addition to the options' own callbacks, so spreading cannot drop it.

When a write should refresh less, list what it affects in `meta` and let the rule honor that list:

```ts
import { matchQuery, type QueryKey } from '@tanstack/query-core';
import { mutationOptions } from '@tanstack/svelte-query'; // or @tanstack/react-query

declare module '@tanstack/query-core' { // or your adapter's module
  interface Register {
    mutationMeta: { invalidates?: QueryKey[] };
  }
}

const queryClient = new QueryClient({
  mutationCache: new MutationCache({
    onSettled: (_data, _error, _variables, _rollback, settled, { client }) =>
      client.invalidateQueries({
        predicate: (cached) =>
          settled.meta?.invalidates?.some((queryKey) => matchQuery({ queryKey }, cached)) ?? true,
      }),
  }),
});

export const removeUser = mutationOptions({
  ...mutation(users.remove),
  meta: { invalidates: [users.list.key, users.get.key] },
});
```

A write without `meta` still refreshes everything. Reach for this when a refetch is measurably expensive, not by default: a precise list goes stale silently when a new read starts depending on the write.

### For one use: spread

Spread the options into what a hook takes. TanStack infers what you add, including `select`:

```ts
const names = createQuery(() => ({
  ...query(users.list),
  select: (all) => all.map((u) => u.name), // string[]
  refetchInterval: 15_000,
}));
```

`select` changes what this observer sees; the cache entry and its key's type still hold the unselected data.

### For a function or a namespace: defaults by key

`setQueryDefaults` and `setMutationDefaults` apply options to every key under a prefix:

```ts
queryClient.setQueryDefaults(['users'], { staleTime: 30_000 });
queryClient.setQueryDefaults(users.list.key, { refetchOnWindowFocus: 'always' });
```

Matching defaults merge in the order they were registered, not most specific first, so register the broad prefix before the narrow one.

TanStack runs mutations in parallel. To make a group take turns, one at a time in the order they were made, give its prefix a shared [scope](https://tanstack.com/query/latest/docs/framework/react/guides/mutations#mutation-scopes):

```ts
queryClient.setMutationDefaults(['folder'], { scope: { id: 'folder' } });
```

Every mutation keyed under `['folder']` now waits for the one before it, and the service is unchanged. The prefix decides who waits, so key a write outside it when it must not hold up the others.

### For a named variant: spread into a definition

When several components share a behavior on top of a function, name it once. Spread the options into your adapter's `mutationOptions` (or `queryOptions`), which infers the callbacks without annotations, and reach the cache through `query(...).queryKey`.

Writing the answer into the cache saves a refetch of a record the write already returned:

```ts
import { mutationOptions } from '@tanstack/svelte-query'; // or @tanstack/react-query

export const updateUser = mutationOptions({
  ...mutation(users.update),
  onSuccess: (saved, _input, _rollback, { client }) =>
    client.setQueryData(query(users.get, { id: saved.id }).queryKey, saved),
});
```

An optimistic update shows the change before the write finishes. If one place shows it, render the mutation's `variables` while it is pending: nothing touches the cache, so there is nothing to roll back. If several places must show it, update the cache and roll back on error:

```ts
export const updateUserOptimistically = mutationOptions({
  ...mutation(users.update),
  onMutate: async (input, { client }) => {
    const key = query(users.get, { id: input.id }).queryKey;
    await client.cancelQueries({ queryKey: key });
    const before = client.getQueryData(key); // User | undefined
    client.setQueryData(key, input);
    return { key, before };
  },
  onError: (_error, _input, rollback, { client }) => {
    if (rollback) client.setQueryData(rollback.key, rollback.before);
  },
});
```

Options callbacks such as these run for every execution. The callbacks passed to `mutate(variables, { onSuccess })` are the component's own and are skipped once the component's observer is gone.

### Function signatures and inference limits

- A keyed function takes no input or one, then options a caller may leave out: `(input?, options?)`. Adapt several inputs to one object. `query` and `mutation` refuse any other shape with a type error that says so.
- `query` calls the function with its input and then `{ signal }`, TanStack's abort signal. A function that reads the signal is cancelled when its last observer leaves. One that never reads it runs to the end and fills the cache.
- `mutation(fn, options)` passes `options` after the input on every run, for a function that takes a progress listener or a signal. TanStack's own mutation context never reaches the function. Optional inputs become `T | void`, so `mutate()` may omit them; `runMutation` still takes a third argument, `undefined`.
- `keyed` maps a plain object's own enumerable string properties. Numeric names become strings; symbols are skipped. Functions are called without a receiver, so pass bound methods or closures, and annotate the parameters of a new wrapper. Spread an object typed by an interface: `keyed(['users'], { ...service })`. Keying a keyed function again replaces its key.
- The input becomes the key, so it must be stable and JSON-serializable. `query(fn)` and `query(fn, undefined)` are one entry. `query(fn, {})` is another; pass the same form everywhere if they should share one.

## Explicit adapters

Prefer keyed functions; keying one function is fine. Use these adapters when a function needs a key of your own, more of TanStack's query context than the signal, or a generic or overloaded signature:

```ts
// lib/query/client.ts
import { QueryClient } from '@tanstack/query-core';

export const queryClient = new QueryClient();
```

```ts
// lib/query/todos.ts
import { resultMutationOptions, resultQueryOptions } from 'wellcrafted/query';
import * as api from '$lib/services/todos'; // returns Result<T, TodoError>

const todosRoot = ['todos'] as const;

export const todoKeys = {
  all: todosRoot,
  lists: [...todosRoot, 'list'] as const,
};

export const todoQueries = {
  list: (filter: TodoFilter) =>
    resultQueryOptions({
      queryKey: [...todoKeys.lists, filter],
      queryFn: () => api.listTodos(filter),
    }),
  detail: (id: string) =>
    resultQueryOptions({
      queryKey: [...todosRoot, 'detail', id],
      queryFn: () => api.getTodo(id),
    }),
};

export const addTodo = resultMutationOptions({
  mutationKey: [...todosRoot, 'add'],
  mutationFn: (title: string) => api.addTodo(title),
  onSuccess: (_todo, _title, _onMutateResult, { client }) =>
    client.invalidateQueries({ queryKey: todoKeys.lists }),
});
```

Hooks take the definitions directly:

```svelte
<script lang="ts">
  import { createMutation, createQuery } from '@tanstack/svelte-query';
  import { addTodo, todoQueries } from '$lib/query/todos';

  let { id }: { id: string } = $props();

  const todo = createQuery(() => todoQueries.detail(id));
  const add = createMutation(() => addTodo);
</script>
```

```tsx
import { useMutation, useQuery } from '@tanstack/react-query';

function Todo({ id }: { id: string }) {
  const todo = useQuery(todoQueries.detail(id));
  const add = useMutation(addTodo);
  // todo.error is TodoError | null
}
```

Anything in TanStack that accepts options takes them too: `useQueries` and `queryClient.query`.

Workflows run the same definitions and get Results back:

```ts
import { runMutation, runQuery } from 'wellcrafted/query';

const { data: todo, error } = await runQuery(queryClient, todoQueries.detail(id));
if (error) return Err(error);

const { error: addError } = await runMutation(queryClient, addTodo, 'Buy milk');
```

## API

### `resultQueryOptions(input)`

Takes TanStack query options whose `queryFn` returns `Result<TQueryFnData, TError>` (sync or async) and returns plain TanStack query options. Every other option (`staleTime`, `enabled`, `select`, `placeholderData`, and so on) passes through unchanged.

The returned `queryKey` carries a `DataTag`, the same tag TanStack's own `queryOptions()` adds. Cache reads and writes through that key are typed:

```ts
const { queryKey } = todoQueries.detail(id);
queryClient.getQueryData(queryKey); // Todo | undefined
queryClient.setQueryData(queryKey, (old) => old && { ...old, done: true });
```

`queryKey` is inferred as a literal tuple, including keys built by spreading a group, so `as const` is optional at the call site.

### `resultMutationOptions(input)`

Takes TanStack mutation options whose `mutationFn` returns `Result<TData, TError>` and returns plain TanStack mutation options. `mutationKey` is required.

`mutationFn(variables, context)` and the lifecycle callbacks receive TanStack's `MutationFunctionContext`, `{ client, meta, mutationKey }`. Use `context.client` to invalidate or update the cache, so the definition never imports a client:

```ts
export const toggleTodo = resultMutationOptions({
  mutationKey: [...todosRoot, 'toggle'],
  mutationFn: (id: string) => api.toggleTodo(id),
  onSuccess: (todo, id, _onMutateResult, { client }) => {
    client.setQueryData(todoQueries.detail(id).queryKey, todo);
    return client.invalidateQueries({ queryKey: todoKeys.lists });
  },
});
```

### `runQuery(client, options)`

```ts
runQuery(client: QueryClient, options): Promise<Result<TData, TError | CancelledError>>
```

Wraps `client.query(options)`, TanStack's imperative read (added in 5.102, replacing `fetchQuery` and `ensureQueryData`). Fresh cached data comes back without a request; stale or missing data is fetched; an in-flight request for the same key is shared. The result lands in the cache, so every observer sees it.

`staleTime` decides what counts as fresh. To accept any cached data and fetch only when the cache is empty, pass `staleTime: 'static'`:

```ts
await runQuery(queryClient, { ...todoQueries.detail(id), staleTime: 'static' });
```

The error side includes TanStack's `CancelledError`, which the call rejects with when the query is cancelled or the client is cleared mid-flight. Check it with `instanceof` (`isCancelledError` is deprecated upstream):

```ts
import { CancelledError } from '@tanstack/query-core';

const { data, error } = await runQuery(queryClient, todoQueries.detail(id));
if (error instanceof CancelledError) return;
if (error) return report(error);
```

### `runMutation(client, options, variables)`

```ts
runMutation(client: QueryClient, options, variables): Promise<Result<TData, TError>>
```

Runs the mutation through a `MutationObserver`, TanStack's public way to run a mutation outside a hook, then detaches the observer so the finished mutation is garbage collected after `gcTime`. Because it goes through the mutation cache, the definition's `onMutate`/`onSuccess`/`onError`/`onSettled` run (and with them any invalidation), and `useIsMutating`, `useMutationState`, mutation scopes, and devtools all see it.

```ts
const { data: todo, error } = await runMutation(queryClient, addTodo, 'Buy milk');
```

## Keys and option factories

The key factory holds groups: the root and the prefixes you invalidate together. A group belongs to no single query. Option factories own the leaf keys, and build each one by spreading a group:

```ts
const todosRoot = ['todos'] as const;

export const todoKeys = {
  all: todosRoot,
  lists: [...todosRoot, 'list'] as const,
};

export const todoQueries = {
  list: (filter: TodoFilter) =>
    resultQueryOptions({ queryKey: [...todoKeys.lists, filter], queryFn: () => api.listTodos(filter) }),
  detail: (id: string) =>
    resultQueryOptions({ queryKey: [...todosRoot, 'detail', id], queryFn: () => api.getTodo(id) }),
};
```

Every key spreads the root, so every key starts with it, and `invalidateQueries({ queryKey: todoKeys.all })` reaches every leaf by construction. The root is its own constant because referencing `todoKeys.all` inside its own object literal can trip TypeScript's circularity check.

Which key to use:

| You want to | Use | Why |
| --- | --- | --- |
| Invalidate, cancel, or refetch a group | `todoKeys.all`, `todoKeys.lists` | A group belongs to no single query, and the key factory imports without the API client or session. |
| Do anything with one entry: read or write its data, invalidate exactly it | `todoQueries.detail(id).queryKey` | The `DataTag` types `getQueryData` and `setQueryData`, and the leaf key lives in one place. |

Extract a leaf key into the key factory only when some code needs it without the option factory, for example a module that cannot reach the API client or session. Keep the smaller piece underneath, and pull it out on its own only when it must be reused on its own.

## Imperative use

`runQuery` and `runMutation` exist to go through the cache: request deduplication, cache fill, staleness, mutation callbacks, and `isMutating`. Use them when something else observes the data, such as a component showing the same todo, or a spinner keyed on `useIsMutating`.

If nothing observes the data, call the service directly. A one-off export script that reads every todo does not need a cache entry.

### Awaiting a mutation in a component

`mutation.mutate(vars, { onSuccess, onError })` is the hook path, and its errors are typed. `mutateAsync` rejects, and TypeScript cannot type a rejection, so do not use it with Result definitions. When a handler must wait for the outcome, run the definition and read pending state from the cache:

```svelte
<script lang="ts">
  import { useIsMutating, useQueryClient } from '@tanstack/svelte-query';
  import { runMutation } from 'wellcrafted/query';
  import { addTodo } from '$lib/query/todos';

  let { title }: { title: string } = $props();

  const queryClient = useQueryClient();
  const adding = useIsMutating({ mutationKey: addTodo.mutationKey });

  async function submit() {
    const { error } = await runMutation(queryClient, addTodo, title);
    if (error) return toast.error(error.message); // typed from the service's Result
    dialog.close();
  }
</script>

<button disabled={adding.current > 0} onclick={submit}>Add</button>
```

The run goes through the same mutation cache as the hook, so callbacks, invalidation, and devtools behave the same. The differences: `useIsMutating` counts every pending run of the key, not only this component's; the outcome lives in the returned Result rather than on a hook object; and the Result arrives even if the component unmounts, where `mutate`'s per-call callbacks would not fire.

## Result in, Result out

Services return Results. `resultQueryOptions` and `resultMutationOptions` adapt them for TanStack. `runQuery` and `runMutation` adapt back for workflows. Pass the Result-returning function straight in; do not unwrap first.

```ts
// Wrong: throws by hand
queryFn: async () => {
  const { data, error } = await api.getTodo(id);
  if (error) throw error;
  return data;
},

// Right
queryFn: () => api.getTodo(id),
```

To change the error a component sees, map it inside `queryFn` and keep returning a Result:

```ts
queryFn: async () => {
  const { data, error } = await api.getTodo(id);
  if (error) return Err({ title: 'Could not load todo', description: error.message });
  return Ok(data);
},
```

## Client lifetime

Definitions take no client. You pass the client where you call: a framework provider for hooks, an argument for `runQuery` and `runMutation`, `context.client` inside mutation callbacks.

- Single-page app: create one client in one module (`export const queryClient = new QueryClient()`) and import it where you call.
- SSR or per-session isolation: create a client per request or session and use the same definitions with it. Nothing leaks between requests because no definition holds a client.

When a definition needs per-session transport (an authenticated fetch, a session-scoped database), build the option factories inside the session constructor. They close over the transport and still take no client. The key factory stays at module level, so code outside the session can still invalidate groups:

```ts
export function createTodoQueries(api: TodoApi) {
  return {
    detail: (id: string) =>
      resultQueryOptions({ queryKey: [...todosRoot, 'detail', id], queryFn: () => api.getTodo(id) }),
  };
}
```

## Testing

Create a fresh `QueryClient` per test with retries off, then drive the definitions with `runQuery` and `runMutation`:

```ts
import { beforeEach, expect, it } from 'bun:test';
import { QueryClient } from '@tanstack/query-core';
import { runMutation, runQuery } from 'wellcrafted/query';
import { expectErr, expectOk } from 'wellcrafted/testing';

let client: QueryClient;
beforeEach(() => {
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
});

it('reads a todo into the cache', async () => {
  const todo = expectOk(await runQuery(client, todoQueries.detail('t1')));
  expect(client.getQueryData(todoQueries.detail('t1').queryKey)).toEqual(todo);
});

it('invalidates lists after adding a todo', async () => {
  const list = todoQueries.list('all');
  await runQuery(client, list);
  expectOk(await runMutation(client, addTodo, 'Buy milk'));
  expect(client.getQueryState(list.queryKey)?.isInvalidated).toBe(true);
});

it('returns the service error', async () => {
  const error = expectErr(await runQuery(client, todoQueries.detail('missing')));
  expect(error.name).toBe('NotFound');
});
```

Because the client is an argument, tests never share cache state and never mock a module-level client.

## Migrating from 0.47

`resultQueries` and `resultMutations` are replaced by `keyed`, `query` and `mutation`. One object holds a namespace's reads and writes, and the use site says which a call is.

| Before | After |
| --- | --- |
| `resultQueries(['users'], { get, list })` and `resultMutations(['users'], { update })` | `keyed(['users'], { get, list, update })` |
| `users.get(id)` | `query(users.get, id)` |
| `users.list()` | `query(users.list)` |
| `userWrites.update` | `mutation(users.update)` |
| `userWrites.update.mutationKey` | `users.update.key` |
| `users.get.key` | `users.get.key` (unchanged) |
| A query method with several arguments, `search(term, page)` | One input object, `search({ term, page })` |
| The `ResultQuery` and `ResultMutation` types | `Keyed<Fn, Key>` for a function with its key |

Query keys keep their shape, `[...namespace, name, [input]]`, so a persisted cache still matches for functions that took no argument or one. A function now receives `{ signal }` as a second argument when it is observed.

## Migrating from 0.44

| Before | After |
| --- | --- |
| `const { defineQuery, defineMutation } = createQueryFactories(queryClient)` | Delete. Import `resultQueryOptions` and `resultMutationOptions`. |
| `defineQuery({ queryKey, queryFn })` | `resultQueryOptions({ queryKey, queryFn })` |
| `defineMutation({ mutationKey, mutationFn })` | `resultMutationOptions({ mutationKey, mutationFn })` |
| `createQuery(() => userQuery.options)` | `createQuery(() => userQuery)` |
| `useMutation(createPost.options)` | `useMutation(createPost)` |
| `await userQuery.fetch()` | `await runQuery(queryClient, userQuery)` |
| `await userQuery.ensure()` | `await runQuery(queryClient, { ...userQuery, staleTime: 'static' })` |
| `await createPost(input)` | `await runMutation(queryClient, createPost, input)` |
| A captured `queryClient` inside `mutationFn` or a callback | `onSuccess: (data, vars, onMutateResult, { client }) => client.invalidateQueries(...)` |
| `defineKeys(...)` | A plain `as const` key factory for groups; leaf keys inside the option factories (see [Keys and option factories](#keys-and-option-factories)). |

Upgrade `@tanstack/query-core` (or your framework adapter) to `5.102.0` or later; `runQuery` calls `client.query`.

## Design rationale

For why a function carries its key and the use site chooses query or mutation, see
[Keyed functions become native TanStack options](../../docs/adr/0001-keyed-functions-become-native-tanstack-options.md).
