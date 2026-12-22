---
name: tanstack-query
description: Compose Result-returning functions into native TanStack Query options. Use when keying a service's functions, observing or running them with query and mutation, writing custom options, cache invalidation, or imperative Result workflows.
---

# TanStack Query with wellcrafted

```typescript
import {
	keyed,
	mutation,
	query,
	resultMutationOptions,
	resultQueryOptions,
	runMutation,
	runQuery,
} from 'wellcrafted/query';
```

Ground behavior claims in `src/query/{keyed,utils}.ts` for the installed version. The module exports these seven functions and requires `@tanstack/query-core` 5.102 or later (optional peer dependency).

`resultQueries` and `resultMutations` no longer exist from 0.48. Neither do `createQueryFactories`, `defineQuery`, `defineMutation`, `defineKeys`, `.options`, `.fetch()`, `.ensure()`, and callable mutations, from 0.45. Migrate them when you see them (table at the end).

## Keyed functions

Name a service's functions once, under one namespace, where the service instance exists:

```typescript
const users = keyed(['users'], { get: userService.get, list: userService.list, update: userService.update });

const user = createQuery(() => query(users.get, { id: userId }));
const update = createMutation(() => mutation(users.update));
update.mutate({ id: userId, name: 'Ada' });
```

- `keyed` returns a function for each one you pass, with a `key`: the namespace, then its name. `users.get.key` is `['users', 'get']`. Nothing marks a function as a read or a write; the place that uses it says which, with `query` or `mutation`.
- A plain call, `await users.update(input)`, returns its Result and skips the client: the invalidation rule does not run and nothing on screen refreshes. Run a write through `mutation` when something observes the data it changes.
- `query(fn, input)` returns native query options. Its key is the function's key, then the input in one list: `query(users.get, { id }).queryKey` is `['users', 'get', [{ id }]]` and `query(users.list).queryKey` is `['users', 'list', []]`. The list keeps an input from reading as a name. `users.get.key` covers every input; `.queryKey` is tagged with the cached data and error, before `select`.
- `mutation(fn)` returns native mutation options keyed by the function's key. The variables are the function's input.
- A keyed function takes no input or one, then options a caller may leave out: `(input?, options?)`. Adapt several inputs to one object. `query` passes `{ signal }` second. A function that reads it is cancelled when its last observer leaves; one that never reads it runs to the end. `mutation(fn, options)` passes `options` second on every run, for a progress listener or a signal; TanStack's mutation context never reaches the function.
- `query` and `mutation` take any Result-returning function with a `key` of strings. A client that already knows each call's name can attach the key itself and skip `keyed`.
- A namespace can have more than one part. For a feature with several kinds of data, key each under its own namespace in a plain object, so functions stay plain verbs and the handle adds the noun: `folder = { notes: keyed(['folder', 'notes'], { delete: notes.delete }) }`, then `const deleteNote = createMutation(() => mutation(folder.notes.delete))`.
- TanStack runs mutations in parallel. To make a group take turns, in order, give its prefix a shared scope: `client.setMutationDefaults(['folder'], { scope: { id: 'folder' } })`. The prefix decides who waits, so key a write outside it when it must not hold up the others.
- Every write refreshes reads through one client rule: a `MutationCache` whose `onSettled` returns `client.invalidateQueries()`. Only observed queries refetch now, the rest when next used, and `staleTime: 'static'` queries never. It reads nothing from the write's key, so it cannot miss a read in another namespace, and a spread cannot drop it. Do not work out which reads a write affects by slicing its mutation key.
- When one write should refresh less, list the keys it affects in `meta: { invalidates: [...] }` (typed through `Register`'s `mutationMeta`) and have the rule's `predicate` match them with `matchQuery`; a write without `meta` still refreshes everything. Use this for a measured cost, not by default.
- Put other behavior where it applies:
  - one use: spread, `createQuery(() => ({ ...query(users.list), select: (all) => all.length }))`;
  - a function or namespace: client defaults by key, `client.setQueryDefaults(users.list.key, {...})` or `setMutationDefaults`;
  - a variant several components share: spread into the adapter's `mutationOptions`/`queryOptions`, which infers callbacks without annotations, and reach the cache through query keys: `onSuccess: (saved, _in, _r, { client }) => client.setQueryData(query(users.get, { id: saved.id }).queryKey, saved)`.
- For an optimistic update shown in one place, render the mutation's `variables` while pending and leave the cache alone. Update the cache in `onMutate`, with rollback in `onError`, only when several places must show it.
- Matching defaults merge in registration order, not by specificity: register the broad prefix first.
- `keyed` uses a plain object's own enumerable string entries. Numeric names become strings; symbols are skipped. Functions are called without a receiver: bind them, and annotate the parameters of new wrappers.
- The input is the key: keep it stable and JSON-serializable. `query(fn)` and `query(fn, {})` are different entries.
- Keep services independent of TanStack.

Prefer keyed functions; keying one function is fine. The explicit adapters below are for a function that needs a key of your own, more of TanStack's query context than the signal, or a generic or overloaded signature.

## 1. Definitions are plain TanStack options

`resultQueryOptions` and `resultMutationOptions` take a Result-returning `queryFn`/`mutationFn` and return ordinary TanStack options. `Ok` resolves, `Err` throws into TanStack's error channel, and the error type is inferred from the Result.

Pass them straight to hooks. There is no `.options` hop:

```typescript
// Svelte 5
const todo = createQuery(() => todoQueries.detail(id));
const add = createMutation(() => addTodo);

// React
const todo = useQuery(todoQueries.detail(id));
const add = useMutation(addTodo);
```

Anything in TanStack that accepts options takes them: `useQueries` and `queryClient.query`. Override by spreading: `{ ...todoQueries.detail(id), enabled: !!id }`.

## 2. Pass the client where you call; never capture it where you define

Definitions take no client.

- Hooks get the client from the framework provider.
- `runQuery(client, options)` and `runMutation(client, options, variables)` take it as an argument.
- Mutation `mutationFn(variables, context)` and every lifecycle callback receive TanStack's `MutationFunctionContext` (`{ client, meta, mutationKey }`). Invalidate through `context.client`:

```typescript
export const addTodo = resultMutationOptions({
	mutationKey: [...todosRoot, 'add'],
	mutationFn: (title: string) => api.addTodo(title),
	onSuccess: (_todo, _title, _onMutateResult, { client }) =>
		client.invalidateQueries({ queryKey: todoKeys.lists }),
});
```

Client lifetime:

- Single-page app: `export const queryClient = new QueryClient()` in one module.
- SSR or per-session isolation: one client per request or session, same definitions.
- Per-session transport (authenticated fetch, session database): build the option factories inside the session constructor. They close over the transport and still take no client. Keep the key factory at module level.

Flag any definition that imports a `queryClient` to call `invalidateQueries` or `setQueryData`; use `context.client` instead.

## 3. Key factory holds groups; option factories own leaf keys

```typescript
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
```

- The key factory holds groups (root and prefixes). A group belongs to no single query.
- Option factories build each leaf key by spreading a group. Spread keys stay literal tuples; `as const` is optional on leaves.
- Every key spreads the root, so `invalidateQueries({ queryKey: todoKeys.all })` reaches every leaf by construction.
- The root is its own constant: referencing `todoKeys.all` inside its own object literal can trip TypeScript's circularity check.

## 4. Which key to use

| You want to | Use |
| --- | --- |
| Invalidate, cancel, or refetch a group | `todoKeys.all`, `todoKeys.lists` |
| Anything about one entry: read or write its data, invalidate exactly it | `todoQueries.detail(id).queryKey` |

`options.queryKey` carries a `DataTag`, so `getQueryData` and `setQueryData` infer the type without a cast, and the leaf key lives in one place:

```typescript
const { queryKey } = todoQueries.detail(id);
queryClient.getQueryData(queryKey); // Todo | undefined
```

Extract a leaf key into the key factory only when some code needs it without the option factory, for example a module that cannot reach the API client or session. Do not pre-extract every leaf "for symmetry".

## 5. Imperative calls go through the cache, or not at all

`runQuery` and `runMutation` exist for deduplication, cache fill, staleness, mutation callbacks, and `isMutating`.

```typescript
const { data: todo, error } = await runQuery(queryClient, todoQueries.detail(id));
if (error instanceof CancelledError) return;
if (error) return Err(error);

const { error: addError } = await runMutation(queryClient, addTodo, todo.title);
```

- `runQuery` wraps `client.query` and returns `Result<TData, TError | CancelledError>`. Fresh cached data returns without a request; stale or missing data is fetched.
- "Any cached data is fine, fetch only on a miss": `runQuery(client, { ...opts, staleTime: 'static' })`.
- Check cancellation with `error instanceof CancelledError` from `@tanstack/query-core`. `isCancelledError` is deprecated upstream.
- `runMutation` runs through a `MutationObserver`, so definition callbacks and invalidation run, and `useIsMutating`, `useMutationState`, scopes, and devtools see it. Returns `Result<TData, TError>`.

If nothing observes the data, call the service directly. Do not route a one-off script through the cache.

In components:

| Need | Call |
| --- | --- |
| Fire and forget | `mutation.mutate(vars, { onSuccess, onError })`; `onError` and `mutation.error` are typed |
| Await the outcome with a typed error | `await runMutation(queryClient, definition, vars)`, with `queryClient` from `useQueryClient()` at component setup and `useIsMutating({ mutationKey: definition.mutationKey })` for the pending flag |
| Never | `mutation.mutateAsync(vars)`: it rejects, and the rejection is untyped |

`useIsMutating` counts every pending run of the key, not only this component's. A mutation hook's `isPending` tracks only runs that hook started, so it stays `false` during a `runMutation` call. Do not add a Result-returning wrapper around the hook.

## 6. Result in, Result out

Services return Results. The `result*Options` adapters turn them into TanStack's contract; `runQuery`/`runMutation` turn TanStack back into Results.

```typescript
// WRONG: unwraps and throws by hand before the adapter
queryFn: async () => {
	const { data, error } = await api.getTodo(id);
	if (error) throw error;
	return data;
},

// RIGHT
queryFn: () => api.getTodo(id),
```

Mapping a service error to a UI error is fine; keep returning a Result:

```typescript
queryFn: async () => {
	const { data, error } = await api.getTodo(id);
	if (error) return Err({ title: 'Could not load todo', description: error.message });
	return Ok(data);
},
```

Also wrong: wrapping `runQuery` or `runMutation` results in `try/catch`. They do not throw.

## Testing

Fresh `QueryClient` per test with `retry: false`, then assert on the Results from `runQuery`/`runMutation` and on the cache:

```typescript
const client = new QueryClient({
	defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
});
const todo = expectOk(await runQuery(client, todoQueries.detail('t1')));
expect(client.getQueryData(todoQueries.detail('t1').queryKey)).toEqual(todo);
```

## Migrating from 0.47

| Before | After |
| --- | --- |
| `resultQueries(ns, { get })` and `resultMutations(ns, { update })` | `keyed(ns, { get, update })` |
| `users.get(id)` / `users.list()` | `query(users.get, id)` / `query(users.list)` |
| `userWrites.update` | `mutation(users.update)` |
| `userWrites.update.mutationKey` | `users.update.key` |
| A query method with several arguments | One input object |

## Migrating from 0.44

| Before | After |
| --- | --- |
| `createQueryFactories(queryClient)` | Delete it. |
| `defineQuery(...)` / `defineMutation(...)` | `resultQueryOptions(...)` / `resultMutationOptions(...)` |
| `createQuery(() => q.options)` / `useQuery(q.options)` | `createQuery(() => q)` / `useQuery(q)` |
| `await q.fetch()` | `await runQuery(queryClient, q)` |
| `await q.ensure()` | `await runQuery(queryClient, { ...q, staleTime: 'static' })` |
| `await mutation(vars)` | `await runMutation(queryClient, mutation, vars)` |
| Captured `queryClient` in a mutation | `context.client` |
| `defineKeys(...)` | Plain `as const` group keys; leaf keys inside option factories |

See also: `result-types` for the Result shape, `define-errors` for error variants.
