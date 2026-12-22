# 0001. Keyed functions become native TanStack options

- **Status:** Accepted; released in 0.48.0
- **Date:** 2026-10-21; revised 2026-11-11 to take functions only; revised 2026-12-21 to key functions and choose query or mutation at the use site
- **Implementation:** `keyed`, `query` and `mutation` in `wellcrafted/query` (`src/query/keyed.ts`), with contract tests.
- **Relates:** [Epicenter](https://github.com/EpicenterHQ/epicenter), whose browser client keys each action by its app and name and can hand it to the same `query` and `mutation`.

## Context

`wellcrafted/query` adapts Result-returning functions through
`resultQueryOptions` and `resultMutationOptions`. Both return ordinary TanStack
options. `runQuery` and `runMutation` execute those options through an explicitly
supplied client and return Results. Query keys already carry TanStack's `DataTag`.

A service repeats its function names and inputs when it becomes a query layer.
A `get(id)` read needs a matching key, a forwarding `queryFn`, and a place in an
exported object. Most of those choices follow one convention: a namespace, the
function's name, and the input it was given. The only thing a function lacks is
the name.

The previous version of this decision supplied the name with two maps,
`resultQueries` and `resultMutations`. Each map also declared, where the
functions were listed, which of them were reads and which were writes. Epicenter
had meanwhile built the same conversion a second way for its own client: its
actions already know their names, so a pair of helpers, `query(action, input)`
and `mutation(action)`, built the options at the use site. Applications that
used both wrote the same operation two ways, and the two designs disagreed
about where the choice between observing and running is made.

Policy is separate from identity. Which reads a write affects, how fresh a read
must be, and whether an update is optimistic are application decisions a Result
signature cannot supply. TanStack already has places for each: options spread at
a use site, defaults registered on the client by key prefix, and the client's
`MutationCache`.

## Decision

**A function carries its cache key, and the place that uses it chooses to
observe it or run it.** `keyed(namespace, methods)` returns the same functions,
each with `key: [...namespace, name]`. `query(fn, input)` and `mutation(fn)`
turn any keyed function into native TanStack options. None of the three takes a
`QueryClient`, creates an observer, or calls a function.

```ts
import { keyed, mutation, query } from 'wellcrafted/query';

const users = keyed(['users'], {
  get: userService.get,
  list: userService.list,
  update: userService.update,
});

const user = createQuery(() => query(users.get, { id: userId }));
const update = createMutation(() => mutation(users.update));
await users.update({ id: userId, name: 'Ada' }); // a plain call
```

### Functions and keys

| Expression | Meaning |
| --- | --- |
| `users.get` | The function passed in, still callable, with `key: ['users', 'get']` |
| `users.get.key` | Untagged prefix matching every input |
| `query(users.get, input)` | Query options with `queryKey: ['users', 'get', [input]]` and a Result-adapting `queryFn` |
| `query(users.get, input).queryKey` | The native key, tagged with the cached data and error types |
| `mutation(users.update)` | Mutation options with `mutationKey: ['users', 'update']` and a Result-adapting `mutationFn` |

A key identifies the function. Only observe operations that are safe to
repeat, since TanStack can refetch automatically. Run a write through
`mutation` even when it returns a record.

Query keys are `[...key, input]`, where `input` is one list holding the supplied
input, `[]` for none. The list separates the input from namespace paths:
`query(users.get, 'list')` is `['users', 'get', ['list']]`, while `list` under
`['users', 'get']` is `['users', 'get', 'list', []]`. Mutation keys are the
function's key.

The key's tag describes cached data before `select`. A prefix carries no claim
about one value's type and can also match nested namespaces. Use the full
`.queryKey` for exact cache reads, writes, and filters.

`query` and `mutation` need only a Result-returning function with a `key` of
strings. A client that already holds each call's name attaches the key itself
and never lists its calls a second time.

### One input, then options

**A keyed function takes no input or one, then options a caller may omit:
`(input?, options?)`.** This is the shape both helpers can call without
knowing the function.

- `query` calls `fn(input, { signal })` with TanStack's abort signal. The
  signal is read only when the function asks for it, because TanStack cancels
  a fetch whose signal was read once its last observer leaves. A function
  that reads it stops then. One that never does runs to the end and fills the
  cache.
- `mutation(fn, options)` calls `fn(variables, options)` on every run, so a
  progress listener or a signal can be bound while the variables stay equal to
  the function's input. TanStack's mutation context is never passed, so it
  cannot become a function's transport options.

The call signature checks whether the function accepts the options the
adapter supplies. The parameter tuple preserves the difference between
`input?: T` and `input: T | undefined` and rules out extra parameters and
unbounded rest arguments.

### Where behavior goes

**A keyed function carries identity, and the helpers add the Result
conversion. One client rule refreshes reads after every write; other behavior
goes where its scope is, using TanStack's existing mechanisms.**

The rule is a `MutationCache` whose `onSettled` returns
`client.invalidateQueries()` with no filter. Every query is marked stale; only
observed queries refetch now, the rest when next used, and `staleTime: 'static'`
queries never. The rule reads nothing from the write's key, so it cannot miss
a read in another namespace and does not depend on how keys are built. It runs
in addition to the options' own callbacks, so a component spreading them cannot
drop it, and returning its promise keeps the write pending until what is on
screen is fresh. A write that should refresh less lists the keys it affects in
`meta.invalidates`, typed through TanStack's `Register`, and the rule's
predicate matches them; a write without `meta` still refreshes everything. The
library documents the rule and does not export it: it is one call, and the
`meta` shape belongs to the application.

- **One use:** spread the options into the hook's options.
  `createQuery(() => ({ ...query(users.list), select: (all) => all.length }))`.
  TanStack infers what is added.
- **A function or namespace:** register defaults on the client by prefix,
  `client.setQueryDefaults(users.list.key, { staleTime: 30_000 })` or
  `setMutationDefaults`.
- **A shared variant:** spread the options into the adapter's `mutationOptions`
  or `queryOptions` and export the result. These infer callback types,
  including an optimistic rollback, without annotations.

Matching defaults merge in registration order, not by specificity, so the
broad prefix is registered first. Defaults are not typed by a query's data;
anything that needs the data's type, such as `select` or a cache update, is
spread where the type is known.

### Scope of automatic mapping

**`keyed` maps plain objects of functions without classifying behavior or
reflecting over arbitrary clients.** Mapping covers own enumerable string
properties; numeric names become strings and symbols are skipped. Functions are
called without a receiver, so callers pass bound methods or closures, and
annotate the parameters of new wrappers. Each entry is a new function, so the
one passed in is not changed and can be keyed under two namespaces.

The input must be a stable, JSON-serializable cache input. Keys describe the
supplied input: `query(fn)` and `query(fn, {})` are different entries. The
helpers do not trim inputs, inspect defaults, or serialize signals, callbacks,
or streams.

`resultQueryOptions` and `resultMutationOptions` remain the Result-conversion
boundary and the path for custom keys, the rest of TanStack's query context,
and generic or overloaded signatures. The runners consume either form.

## Consequences

- A service's query layer is one call. Reads and writes share one object, with
  no handwritten key maps, forwarding functions, or repeated parameter types.
- Applications and clients that key their own functions use one pair of
  helpers, so an operation is written the same way whichever produced it.
- A use site names its choice: `query(users.get, input)` is longer than the
  `users.get(input)` of the previous version, and `mutation(users.update)`
  builds its options on each call.
- **A plain call is one keystroke from a cached one.** `await users.update(input)`
  skips the client, so the invalidation rule does not run and nothing observing
  the data refreshes. Writes whose data is on screen go through `mutation`.
- A query function takes one input. A read with several arguments is adapted to
  one object, as mutations already were.
- An observed function can cancel its own request by forwarding the signal.
- Invalidation has one default: every write refreshes what is on screen.
  Other policy has two homes: the client, by key, and the use site, by
  spread. A shared variant is an ordinary exported options object.
- Function names become cache identity. Renaming one changes its key; a
  persisted query cache needs an invalidation or version policy.
- The inferred error type describes expected failures. Callback and
  programming exceptions keep the existing TanStack and runner behavior.

## Considered alternatives

- **Keep only explicit adapters.** Every key is independent, but regular
  namespaces repeat derivable identity and forwarding. They remain the path for
  exceptions.
- **Two maps that classify at definition**, `resultQueries` and
  `resultMutations` (the previous version). Entries read shorter at a use site,
  `users.get(id)` and `userWrites.update`. Every resource needed a pair of
  objects, a function could be one kind only, an entry could not be called
  plainly, and a client that already keyed its calls could not use the maps, so
  it grew its own helpers.
- **Descriptors in the map** (`{ queryFn, staleTime, select }`, the first
  version). Typing them took two extra inferred type maps, an optimistic
  `onMutate` still needed every parameter annotated, and a setting could live
  in the definition, the client, or the use site. Spreading and client defaults
  cover the same cases with TanStack's own inference.
- **One grouped factory whose entries are options.** Rejected earlier because
  mutation callbacks written inside it would refer back into a result still
  under construction. Keyed functions hold no callbacks, so one object now holds
  reads and writes without that cycle.
- **Expose both modes on every function** (`fn.query(input)`, `fn.mutation`).
  A plain call would allocate options it never uses, and every keyed function
  would carry two members. Two standalone helpers build options only when asked.
- **Pass every argument through**, keeping several positional query arguments.
  The helper could not tell an argument from options, so it could not pass the
  signal without risking that it lands in an optional parameter.
- **A recursive proxy.** Plain selected functions already exist at runtime.
- **Derive scope from the mutation key**, such as invalidating
  `mutationKey.slice(0, -1)`. It guesses what a write affects from how keys are
  built: it misses reads in other namespaces silently, gives a hand-written key
  the wrong scope, and turns a one-segment key into "everything". Invalidating
  everything costs only the refetch of observed queries and cannot miss one.
- **Precise invalidation by default**, through callbacks or `meta` on every
  write. A precise list goes stale silently when a new read starts depending on
  a write. `meta.invalidates` stays available for a write whose refresh is
  measurably expensive.
- **No global rule**, which the first version chose. Every write would carry its
  own invalidation, and a spread that replaced `onSuccess` would drop it.

## References

- [TanStack mutation callbacks](https://tanstack.com/query/latest/docs/framework/react/guides/mutations)
- [Invalidation from mutations](https://tanstack.com/query/latest/docs/framework/react/guides/invalidations-from-mutations)
- [Query defaults](https://tanstack.com/query/latest/docs/reference/QueryClient#queryclientsetquerydefaults)
- [Automatic query invalidation after mutations](https://tkdodo.eu/blog/automatic-query-invalidation-after-mutations)
- [tRPC's native options integration](https://trpc.io/blog/introducing-tanstack-react-query-client)
