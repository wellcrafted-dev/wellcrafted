import type { MutationObserverOptions } from "@tanstack/query-core";
import type { Result, UnwrapErr, UnwrapOk } from "../result/index.js";
import {
	type ResultQueryOptions,
	resultMutationOptions,
	resultQueryOptions,
} from "./utils.js";

type Answer = Result<unknown, unknown>;
type ResultFn = (...args: never[]) => Answer | Promise<Answer>;
type Key = readonly string[];

type QueryContext = { signal: AbortSignal };

/**
 * A constraint on the call an adapter makes. The never defaults leave each
 * function free to choose its input and options. A query supplies the signal.
 */
type KeyedCall<Options = never, Input = never> = {
	readonly key: Key;
	(input: Input, options?: Options): Answer | Promise<Answer>;
};

/** Keep the input tuple intact, including the difference between x?: T and x: T | undefined. */
type Input<Args extends unknown[]> = Args extends [unknown?]
	? Args
	: Args extends [...infer I extends [unknown?], options?: unknown]
		? I
		: never;

type Options<Args extends unknown[]> = Args extends [unknown?, unknown?]
	? [options?: Args[1]]
	: never;

type Variables<Args extends unknown[]> =
	| Args[0]
	// biome-ignore lint/suspicious/noConfusingVoidType: TanStack permits mutate() when its variables include void.
	| ([] extends Args ? void : never);

// Even a required input can admit undefined, which the cache stores as [].
type CachedInput<A extends unknown[]> =
	| A
	| (undefined extends A[0] ? [] : never);

type Cached<
	R extends Answer,
	K extends readonly unknown[],
> = ResultQueryOptions<UnwrapOk<R>, UnwrapErr<R>, UnwrapOk<R>, UnwrapOk<R>, K>;

type Mutation<R extends Answer, V, K extends Key> = MutationObserverOptions<
	UnwrapOk<R>,
	UnwrapErr<R>,
	V
> & { mutationKey: K };

/** A function keyed before loses that key, so keying it again gives one key. */
type Unkeyed<F extends ResultFn> = F extends { key: unknown }
	? (...args: Parameters<F>) => ReturnType<F>
	: F;

/** Keep the original call signatures, including generics, when adding a key. */
export type Keyed<Fn extends ResultFn, K extends Key = Key> = Fn & {
	readonly key: K;
};

/**
 * Give each function a `key`: the namespace, then its own name.
 *
 * Each entry calls the function you passed, so a plain call still returns its
 * Result and touches no cache. Where a function is used decides the rest:
 * `query(fn, input)` to observe it, `mutation(fn)` to run it through a
 * client. `fn.key` is the prefix for defaults and invalidation.
 *
 * Own enumerable string properties are mapped; numeric names become strings.
 * Functions are called without a receiver, so pass bound methods or closures,
 * and annotate the parameters of new wrappers. Spread an object typed by an
 * interface: `keyed(['users'], { ...service })`.
 *
 * @example
 * ```ts
 * const users = keyed(['users'], { get: service.get, update: service.update });
 * users.get.key;                                // ['users', 'get']
 * await users.update({ id: 'u1', name: 'Ada' }); // a plain call
 * createQuery(() => query(users.get, { id: 'u1' }));
 * createMutation(() => mutation(users.update));
 * ```
 */
export function keyed<const N extends Key, M extends Record<string, ResultFn>>(
	namespace: N,
	methods: M,
): {
	[K in keyof M & (string | number)]: Keyed<
		Unkeyed<M[K]>,
		readonly [...N, `${K}`]
	>;
};
export function keyed(namespace: Key, methods: Record<string, ResultFn>) {
	return Object.fromEntries(
		Object.entries(methods).map(
			([name, method]) =>
				[
					name,
					Object.assign((...args: never[]) => method(...args), {
						key: Object.freeze([...namespace, name]),
					}),
				] as const,
		),
	);
}

/**
 * Query options for a keyed function: `queryKey` is its key, then the input
 * in one list (`[]` for none or `undefined`), and `queryFn` adapts its Result.
 *
 * The function is called with the input and then `{ signal }`, TanStack's
 * abort signal. A function that reads the signal is cancelled when its last
 * observer leaves. One that never reads it runs to the end and fills the
 * cache.
 *
 * @example
 * ```ts
 * createQuery(() => query(users.get, { id }));
 * createQuery(() => ({ ...query(users.list), select: (all) => all.length }));
 * client.getQueryData(query(users.get, { id }).queryKey); // User | undefined
 * client.invalidateQueries({ queryKey: users.get.key });   // every input
 * ```
 */
export function query<F extends KeyedCall<QueryContext>>(
	fn: F,
	...input: Input<Parameters<F>>
): Cached<
	Awaited<ReturnType<F>>,
	readonly [...F["key"], CachedInput<Input<Parameters<F>>>]
>;
export function query(
	fn: KeyedCall<QueryContext, unknown>,
	input?: unknown,
): unknown {
	// Omitted and explicit undefined share a cache entry.
	const given = input === undefined ? [] : [input];
	return resultQueryOptions({
		queryKey: [...fn.key, given] as const,
		queryFn: (context) =>
			fn(input, {
				// Only reading the signal opts into cancellation when the last observer leaves.
				get signal() {
					return context.signal;
				},
			}),
	});
}

/**
 * Mutation options for a keyed function: `mutationKey` is its key, and
 * `mutationFn` adapts its Result. The variables are the function's input.
 *
 * `options` are passed after the input on every run, for a function that
 * takes a progress listener or a signal. TanStack's own mutation context
 * never reaches the function.
 *
 * @example
 * ```ts
 * createMutation(() => mutation(users.update));
 * await runMutation(client, mutation(users.update), { id: 'u1', name: 'Ada' });
 * createMutation(() => mutation(files.upload, { onUpdate: showProgress }));
 * ```
 */
export function mutation<F extends KeyedCall>(
	fn: F,
	...options: Options<Parameters<F>>
): Mutation<Awaited<ReturnType<F>>, Variables<Parameters<F>>, F["key"]>;
export function mutation(fn: KeyedCall<unknown, unknown>, options?: unknown) {
	const mutationKey = fn.key;
	return {
		...resultMutationOptions({
			mutationKey,
			mutationFn: (input: unknown) => fn(input, options),
		}),
		mutationKey,
	};
}
