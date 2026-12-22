import type { MutationObserverOptions } from "@tanstack/query-core";
import type { Result } from "../result/index.js";
import {
	type ResultQueryOptions,
	resultMutationOptions,
	resultQueryOptions,
} from "./utils.js";

type MaybePromise<T> = T | Promise<T>;
type ResultFn = (...args: never[]) => MaybePromise<Result<unknown, unknown>>;
type KeyedFn = ResultFn & { readonly key: readonly string[] };

// Exclude the impossible Err<never> branch before inspecting the discriminator.
// Structural Ok/Err matching alone also treats Err<never> as Ok<null>.
type ResultData<R> = R extends { error: never }
	? never
	: R extends { error: null; data: infer D }
		? D
		: never;
type ResultError<R> = R extends { error: null }
	? never
	: R extends { error: infer E }
		? E
		: never;
type Data<F extends ResultFn> = ResultData<Awaited<ReturnType<F>>>;
type Failure<F extends ResultFn> = ResultError<Awaited<ReturnType<F>>>;

/** The input as a caller supplies it: none, required, or optional. */
type InputOf<F extends ResultFn> = Parameters<F> extends []
	? []
	: Parameters<F> extends [infer I, ...unknown[]]
		? [input: I]
		: Parameters<F> extends [(infer I)?, ...unknown[]]
			? [input?: I]
			: never;

/** What a function accepts after its input, or `never` when it takes nothing more. */
type OptionsOf<F extends ResultFn> = Parameters<F> extends [unknown?]
	? never
	: Parameters<F>[1];

type Variables<F extends ResultFn> = InputOf<F> extends []
	? // biome-ignore lint/suspicious/noConfusingVoidType: TanStack void variables permit omitted mutation inputs.
		void
	: InputOf<F> extends [infer I]
		? I
		: InputOf<F> extends [(infer I)?]
			? // biome-ignore lint/suspicious/noConfusingVoidType: Optional inputs use TanStack void variables.
				I | void
			: never;

type OneInput =
	"wellcrafted/query: a keyed function takes one input, then optional options; adapt it to one object";
type SignalSecond =
	"wellcrafted/query: a query passes { signal } as the second argument; adapt extra arguments to one object";

/** One input, then options a caller may leave out. Anything else is refused by name. */
type Runnable<F extends ResultFn> = Parameters<F> extends [unknown?]
	? F
	: Parameters<F> extends [unknown?, unknown?]
		? undefined extends Parameters<F>[1]
			? F
			: OneInput
		: OneInput;

/** Runnable, and its options can hold the signal a query passes. */
type Watchable<F extends ResultFn> = Parameters<F> extends [unknown?]
	? F
	: Runnable<F> extends OneInput
		? OneInput
		: { signal: AbortSignal } extends NonNullable<Parameters<F>[1]>
			? F
			: SignalSecond;

/** A function keyed before loses that key, so keying it again gives one key. */
type Unkeyed<F extends ResultFn> = F extends { key: unknown }
	? (...args: Parameters<F>) => ReturnType<F>
	: F;

/** `Fn` with the cache key it was given. */
export type Keyed<
	Fn extends ResultFn,
	K extends readonly string[] = readonly string[],
> = Fn & { readonly key: K };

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
export function keyed<
	const N extends readonly string[],
	M extends Record<string, ResultFn>,
>(
	namespace: N,
	methods: M,
): {
	[K in keyof M & (string | number)]: Keyed<
		Unkeyed<M[K]>,
		readonly [...N, `${K}`]
	>;
} {
	return Object.fromEntries(
		Object.entries(methods).map(([name, method]) => [
			name,
			Object.assign((...args: never[]) => method(...args), {
				key: Object.freeze([...namespace, name]),
			}),
		]),
	) as never;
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
export function query<F extends KeyedFn>(
	fn: F & Watchable<F>,
	...input: InputOf<F>
): ResultQueryOptions<
	Data<F>,
	Failure<F>,
	Data<F>,
	Data<F>,
	readonly [...F["key"], InputOf<F>]
> {
	const key: F["key"] = fn.key;
	const call = fn as unknown as (
		input: unknown,
		options: { signal: AbortSignal },
	) => MaybePromise<Result<Data<F>, Failure<F>>>;
	// `query(fn)` and `query(fn, undefined)` are one cache entry.
	const given = (input[0] === undefined ? [] : input) as InputOf<F>;
	return resultQueryOptions({
		queryKey: [...key, given] as const,
		queryFn: (context) =>
			call(given[0], {
				// TanStack cancels a fetch whose signal was read once its last
				// observer leaves. Reading it only on request leaves that choice
				// to the function.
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
export function mutation<F extends KeyedFn>(
	fn: F & Runnable<F>,
	options?: OptionsOf<F>,
): MutationObserverOptions<Data<F>, Failure<F>, Variables<F>> & {
	mutationKey: F["key"];
} {
	const mutationKey: F["key"] = fn.key;
	const call = fn as unknown as (
		input: unknown,
		options: unknown,
	) => MaybePromise<Result<Data<F>, Failure<F>>>;
	return {
		...resultMutationOptions({
			mutationKey,
			mutationFn: (input: Variables<F>) => call(input, options),
		}),
		mutationKey,
	};
}
