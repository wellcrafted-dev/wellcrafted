import type { Err } from "../result/result.js";

/**
 * Base type for any tagged error, used as a minimum constraint.
 */
export type AnyTaggedError = { name: string; message: string };

// =============================================================================
// defineErrors type machinery
// =============================================================================

/** Constructor return must include `message: string`. */
export type ErrorBody = { message: string };

type NotJson =
	"Every field on an error must be JSON. A caught value, Date, function or class instance is not: put what it says in `message`.";

/**
 * `T` when every part of it survives `JSON.stringify`; otherwise the part that
 * does not is replaced by something the value cannot be assigned to, so the
 * variant stops compiling.
 *
 * `undefined` is allowed because an optional field is simply left out of JSON.
 * The check looks six levels into a field and trusts anything deeper, which
 * is what lets a type that contains itself (a tree, `JsonValue`) through.
 */
type JsonField<T, Depth extends unknown[] = []> = Depth["length"] extends 6
	? T
	: 0 extends 1 & T
		? // `any` is assignable to everything but `never`, so only `never` refuses it
			never
		: [unknown] extends [T]
			? NotJson
			: T extends string | number | boolean | null | undefined
				? T
				: // biome-ignore lint/suspicious/noExplicitAny: matches any function
					T extends (...args: any[]) => any
					? NotJson
					: T extends object
						? [keyof T] extends [never]
							? // `object` and `{}` name no fields, so they could hold anything
								NotJson
							: { [K in keyof T]: JsonField<T[K], [...Depth, unknown]> }
						: NotJson;

/**
 * Per-key validation: tells the user exactly what `name` will be stamped as,
 * and that every field must be JSON.
 *
 * `name` is stamped by the factory itself (`{ name: K } & ReturnType<fn>`);
 * a user-provided `name` would be silently overwritten, so we error loudly.
 */
type ValidateErrorBody<K extends string, R> = {
	message: string;
	name?: `The 'name' key is reserved as '${K}'. Remove it.`;
} & { [F in keyof R]: JsonField<R[F]> };

/** The config: each key is a variant name, each value is a constructor function. */
// biome-ignore lint/suspicious/noExplicitAny: required for TypeScript's function type inference
export type ErrorsConfig = Record<string, (...args: any[]) => ErrorBody>;

/** Validates each config entry, injecting the key-specific `name` reservation message. */
export type ValidatedConfig<T extends ErrorsConfig> = {
	// biome-ignore lint/suspicious/noExplicitAny: required for TypeScript's function type inference
	[K in keyof T & string]: T[K] extends (...args: infer A) => infer R
		? (...args: A) => R & ValidateErrorBody<K, R>
		: T[K];
};

/** Single factory: takes constructor args, returns Err-wrapped error. */
type ErrorFactory<
	TName extends string,
	// biome-ignore lint/suspicious/noExplicitAny: required for TypeScript's function type inference
	TFn extends (...args: any[]) => ErrorBody,
> = {
	[K in TName]: (
		...args: Parameters<TFn>
	) => Err<Readonly<{ name: TName } & ReturnType<TFn>>>;
};

// biome-ignore lint/suspicious/noExplicitAny: standard TypeScript pattern for UnionToIntersection
type UnionToIntersection<U> = (U extends any ? (k: U) => void : never) extends (
	k: infer I,
) => void
	? I
	: never;

/** Return type of `defineErrors`. Maps each config key to its factory. */
export type DefineErrorsReturn<TConfig extends ErrorsConfig> =
	UnionToIntersection<
		{
			[K in keyof TConfig & string]: ErrorFactory<K, TConfig[K]>;
		}[keyof TConfig & string]
	>;

/** Extract the error type from a single factory. */
export type InferError<T> =
	// biome-ignore lint/suspicious/noExplicitAny: required for conditional type inference
	T extends (...args: any[]) => Err<infer R> ? R : never;

/** Extract union of ALL error types from a defineErrors return. */
export type InferErrors<T> = {
	// biome-ignore lint/suspicious/noExplicitAny: required for conditional type inference
	[K in keyof T]: T[K] extends (...args: any[]) => Err<infer R> ? R : never;
}[keyof T];
