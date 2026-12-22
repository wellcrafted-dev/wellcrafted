/** Verifies keys, plain calls, per-function inference, and composition by spread and by client policy. */
import { describe, expect, expectTypeOf, it } from "bun:test";
import {
	type CancelledError,
	type DataTag,
	type dataTagErrorSymbol,
	MutationCache,
	type MutationKey,
	MutationObserver,
	matchQuery,
	QueryClient,
	type QueryKey,
	QueryObserver,
} from "@tanstack/query-core";
import { Err, Ok, type Result } from "../result/index.js";
import { keyed, mutation, query, runMutation, runQuery } from "./index.js";

type User = { id: string; name: string };
type NotFound = { name: "NotFound"; message: string };
type SaveError = { name: "SaveError"; message: string };
const user: User = { id: "u1", name: "Ada" };
const missing: NotFound = { name: "NotFound", message: "Missing user" };
const getUser = (id: string): Result<User, NotFound> =>
	id === "missing" ? Err(missing) : Ok({ ...user, id });
const listUsers = async (): Promise<Result<User[], never>> => Ok([user]);
const events = (filter?: { active?: boolean }): Result<boolean, never> =>
	Ok(filter?.active ?? false);
const updateUser = async (input: User): Promise<Result<User, SaveError>> =>
	Ok(input);
const logout = (): Result<null, never> => Ok(null);
const rename = (input?: { name: string }): Result<string, never> =>
	Ok(input?.name ?? "anonymous");

describe("keyed", () => {
	it("gives each function its key and leaves a plain call unchanged", async () => {
		const users = keyed(["users"], { getUser, listUsers, updateUser });
		expectTypeOf(users.getUser.key).toEqualTypeOf<
			readonly ["users", "getUser"]
		>();
		expect(users.getUser.key).toEqual(["users", "getUser"]);
		expect(Object.isFrozen(users.getUser.key)).toBe(true);
		expectTypeOf(users.getUser).parameters.toEqualTypeOf<
			Parameters<typeof getUser>
		>();

		const got = users.getUser("u2");
		expectTypeOf(got).toEqualTypeOf<Result<User, NotFound>>();
		expect(got).toEqual(Ok({ ...user, id: "u2" }));
		expect(await users.updateUser(user)).toEqual(Ok(user));
	});

	it("preserves generic inference for plain calls", () => {
		const api = keyed(["local"], { echo: <T>(value: T) => Ok(value) });
		expectTypeOf(api.echo("hello").data).toEqualTypeOf<string>();
		expectTypeOf(api.echo(42).data).toEqualTypeOf<number>();
	});

	it("keys the same function apart under two namespaces", () => {
		const a = keyed(["a"], { getUser });
		const b = keyed(["b", "nested"], { getUser });
		expect(a.getUser.key).toEqual(["a", "getUser"]);
		expect(b.getUser.key).toEqual(["b", "nested", "getUser"]);
		expect("key" in getUser).toBe(false);
	});

	it("a function keyed again takes the new key alone", () => {
		const first = keyed(["a"], { getUser });
		const second = keyed(["b"], { get: first.getUser });
		expectTypeOf(second.get.key).toEqualTypeOf<readonly ["b", "get"]>();
		expect(second.get.key).toEqual(["b", "get"]);
		const queryKey: readonly unknown[] = query(second.get, "u1").queryKey;
		expect(queryKey).toEqual(["b", "get", ["u1"]]);
	});

	it("construction, query() and mutation() never call the function", () => {
		let calls = 0;
		const service = () => {
			calls++;
			return Ok(null);
		};
		const namespace = Object.freeze(["users"] as const);
		const users = keyed(namespace, Object.freeze({ read: service }));
		query(users.read);
		mutation(users.read);
		expect(calls).toBe(0);
	});

	it("computed prototype names remain ordinary own entries", async () => {
		const users = keyed(["users"], { ["__proto__"]: () => Ok("own") });
		const client = new QueryClient();
		expect(Object.hasOwn(users, "__proto__")).toBe(true);
		expect(Object.keys(users)).toEqual(["__proto__"]);
		expect(Object.getPrototypeOf(users)).toBe(Object.prototype);
		expect(await runQuery(client, query(users.__proto__))).toEqual(Ok("own"));
		expect(
			await runMutation(client, mutation(users.__proto__), undefined),
		).toEqual(Ok("own"));
	});

	it("numeric names use JavaScript string keys while symbol entries are not mapped", async () => {
		const hidden = Symbol("hidden");
		const users = keyed(["users"], { 0: getUser, [hidden]: getUser });
		expectTypeOf(users[0].key).toEqualTypeOf<readonly ["users", "0"]>();
		expect(users[0].key).toEqual(["users", "0"]);
		expect(Object.getOwnPropertySymbols(users)).toHaveLength(0);
		expect(await runQuery(new QueryClient(), query(users[0], "u1"))).toEqual(
			Ok(user),
		);
	});
});

describe("query", () => {
	it("keys by the function, then the input, and tags the cached type", () => {
		const users = keyed(["users"], { getUser, listUsers, events });
		const client = new QueryClient();
		const key = query(users.getUser, "u1").queryKey;
		expectTypeOf(key).toEqualTypeOf<
			DataTag<readonly ["users", "getUser", [input: string]], User, NotFound>
		>();
		expectTypeOf(client.getQueryData(key)).toEqualTypeOf<User | undefined>();
		expectTypeOf(
			client.getQueryData(query(users.listUsers).queryKey),
		).toEqualTypeOf<User[] | undefined>();
		expectTypeOf<
			(typeof key)[typeof dataTagErrorSymbol]
		>().toEqualTypeOf<NotFound>();
		expect<unknown>(key).toEqual(["users", "getUser", ["u1"]]);
		expect<unknown>(query(users.listUsers).queryKey).toEqual([
			"users",
			"listUsers",
			[],
		]);
		expect<unknown>(query(users.events).queryKey).toEqual([
			"users",
			"events",
			[],
		]);
		expect<unknown>(query(users.events, {}).queryKey).toEqual([
			"users",
			"events",
			[{}],
		]);
	});

	it("the input list prevents path collisions, and an omitted input is `undefined` but not `{}`", async () => {
		const client = new QueryClient();
		const users = keyed(["users"], { getUser, events });
		const nested = keyed(["users", "getUser"], { list: listUsers });
		await runQuery(client, query(users.getUser, "list"));
		await runQuery(client, query(nested.list));
		await runQuery(client, query(users.events));
		await runQuery(client, query(users.events, undefined));
		await runQuery(client, query(users.events, {}));
		const cachedUser = client.getQueryData(
			query(users.getUser, "list").queryKey,
		);
		expect(cachedUser).toEqual({ ...user, id: "list" });
		const cachedList = client.getQueryData(query(nested.list).queryKey);
		expect(cachedList).toEqual([user]);
		expect(client.getQueryCache().getAll()).toHaveLength(4);
	});

	it("calls the function with its input, then TanStack's signal, and no receiver", async () => {
		const client = new QueryClient();
		let received: unknown[] = [];
		let receiver: unknown = "unset";
		const service = {
			read(
				this: unknown,
				id?: string,
				options?: { signal?: AbortSignal },
			): Result<string, never> {
				received = [id, options?.signal];
				receiver = this;
				return Ok(id ?? "empty");
			},
		};
		const users = keyed(["users"], { read: service.read });
		await runQuery(client, query(users.read));
		expect(received[0]).toBeUndefined();
		expect(received[1]).toBeInstanceOf(AbortSignal);
		expect(receiver).toBeUndefined();
		await runQuery(client, query(users.read, "u1"));
		expect(received[0]).toBe("u1");
	});

	it("a function that never reads the signal finishes after its last observer leaves", async () => {
		const client = new QueryClient();
		const gate = Promise.withResolvers<Result<User[], never>>();
		const users = keyed(["users"], { list: () => gate.promise });
		const unsubscribe = new QueryObserver(client, query(users.list)).subscribe(
			() => {},
		);
		const waiting = runQuery(client, query(users.list));
		unsubscribe();
		gate.resolve(Ok([user]));
		expect(await waiting).toEqual(Ok([user]));
		const cached = client.getQueryData(query(users.list).queryKey);
		expect(cached).toEqual([user]);
	});

	it("a function that reads the signal is cancelled when its last observer leaves", async () => {
		const client = new QueryClient();
		const gate = Promise.withResolvers<Result<User[], never>>();
		let aborted = false;
		const users = keyed(["users"], {
			list: (_input?: undefined, options?: { signal?: AbortSignal }) => {
				options?.signal?.addEventListener("abort", () => {
					aborted = true;
				});
				return gate.promise;
			},
		});
		const unsubscribe = new QueryObserver(client, query(users.list)).subscribe(
			() => {},
		);
		await Promise.resolve();
		unsubscribe();
		expect(aborted).toBe(true);
		gate.resolve(Ok([user]));
		await gate.promise;
		const cached = client.getQueryData(query(users.list).queryKey);
		expect(cached).toBeUndefined();
	});

	it("a function's key invalidates every input of that function alone", async () => {
		const client = new QueryClient();
		const users = keyed(["users"], { getUser, events });
		await runQuery(client, query(users.getUser, "u1"));
		await runQuery(client, query(users.getUser, "u2"));
		await runQuery(client, query(users.events));
		await client.invalidateQueries({ queryKey: users.getUser.key });
		expect(
			client.getQueryState(query(users.getUser, "u1").queryKey)?.isInvalidated,
		).toBe(true);
		expect(
			client.getQueryState(query(users.getUser, "u2").queryKey)?.isInvalidated,
		).toBe(true);
		expect(
			client.getQueryState(query(users.events).queryKey)?.isInvalidated,
		).toBe(false);
	});

	it("sync and async Results convert through runners and preserve error identity", async () => {
		const client = new QueryClient();
		const users = keyed(["users"], { getUser, listUsers });
		expect(await runQuery(client, query(users.getUser, "u1"))).toEqual(
			Ok(user),
		);
		expect(await runQuery(client, query(users.listUsers))).toEqual(Ok([user]));
		const result = await runQuery(client, {
			...query(users.getUser, "missing"),
			retry: false,
		});
		expectTypeOf(result).toEqualTypeOf<
			Result<User, NotFound | CancelledError>
		>();
		expect(result.error).toBe(missing);
	});

	it("options spread at the use site are inferred, and select leaves the cache tag alone", async () => {
		const client = new QueryClient();
		const users = keyed(["users"], { getUser, listUsers });
		const count = await runQuery(client, {
			...query(users.listUsers),
			select: (all) => all.length,
		});
		expectTypeOf(count).toEqualTypeOf<Result<number, CancelledError>>();
		expect(count).toEqual(Ok(1));
		const name = {
			...query(users.getUser, "u1"),
			select: (u: User) => u.name,
			retry: (_count: number, error: NotFound) => {
				expectTypeOf(error).toEqualTypeOf<NotFound>();
				return false;
			},
		};
		await runQuery(client, name);
		const observer = new QueryObserver(client, name);
		expectTypeOf(observer.getCurrentResult().data).toEqualTypeOf<
			string | undefined
		>();
		expect(observer.getCurrentResult().data).toBe("Ada");
		const cached = client.getQueryData(name.queryKey);
		expectTypeOf(cached).toEqualTypeOf<User | undefined>();
		expect(cached).toEqual(user);
	});

	it("query defaults set by a function's key apply to every input", async () => {
		let calls = 0;
		const users = keyed(["users"], {
			getUser: (id: string): Result<User, NotFound> => {
				calls++;
				return getUser(id);
			},
		});
		const client = new QueryClient();
		client.setQueryDefaults(users.getUser.key, { staleTime: Infinity });
		await runQuery(client, query(users.getUser, "u1"));
		await runQuery(client, query(users.getUser, "u1"));
		await runQuery(client, query(users.getUser, "u2"));
		expect(calls).toBe(2);
	});
});

describe("mutation", () => {
	it("variables are the function's input, and only they reach it", async () => {
		const client = new QueryClient();
		let received: unknown[] = [];
		const users = keyed(["users"], {
			updateUser,
			logout,
			rename,
			record: (...args: [input?: { name: string }]) => {
				received = args;
				return Ok(null);
			},
		});
		const logoutObserver = new MutationObserver(client, mutation(users.logout));
		const renameObserver = new MutationObserver(client, mutation(users.rename));
		const updateObserver = new MutationObserver(
			client,
			mutation(users.updateUser),
		);
		const recordObserver = new MutationObserver(client, mutation(users.record));
		expectTypeOf<Parameters<typeof logoutObserver.mutate>[0]>().toEqualTypeOf<
			// biome-ignore lint/suspicious/noConfusingVoidType: Assert the native optional parameter type exactly.
			void | undefined
		>();
		expectTypeOf<Parameters<typeof renameObserver.mutate>[0]>().toEqualTypeOf<
			// biome-ignore lint/suspicious/noConfusingVoidType: Assert the native optional parameter type exactly.
			{ name: string } | void | undefined
		>();
		expectTypeOf<
			Parameters<typeof updateObserver.mutate>[0]
		>().toEqualTypeOf<User>();
		// Native mutationKey intersects the general MutationKey with our literal key.
		expectTypeOf(mutation(users.updateUser).mutationKey).toEqualTypeOf<
			MutationKey & readonly ["users", "updateUser"]
		>();
		expect(mutation(users.updateUser).mutationKey).toEqual([
			"users",
			"updateUser",
		]);
		expect(
			await runMutation(client, mutation(users.logout), undefined),
		).toEqual(Ok(null));
		expect(
			await runMutation(client, mutation(users.rename), undefined),
		).toEqual(Ok("anonymous"));
		expect(
			await runMutation(client, mutation(users.rename), { name: "Ada" }),
		).toEqual(Ok("Ada"));
		expect(await runMutation(client, mutation(users.updateUser), user)).toEqual(
			Ok(user),
		);
		expect(await logoutObserver.mutate()).toBeNull();
		expect(await renameObserver.mutate()).toBe("anonymous");
		await recordObserver.mutate();
		// The input, then the options no one bound: never TanStack's context.
		expect(received).toEqual([undefined, undefined]);
	});

	it("binds options after the input without changing the variables", async () => {
		const steps: string[] = [];
		const files = keyed(["files"], {
			upload: async (
				input: { name: string },
				options?: { signal?: AbortSignal; onUpdate?: (step: string) => void },
			): Promise<Result<string, never>> => {
				options?.onUpdate?.("sending");
				return Ok(input.name);
			},
		});
		const options = mutation(files.upload, {
			onUpdate: (step) => steps.push(step),
		});
		expect(
			await runMutation(new QueryClient(), options, { name: "a.txt" }),
		).toEqual(Ok("a.txt"));
		expect(steps).toEqual(["sending"]);
		// A plain call takes the same options.
		expect(await files.upload({ name: "b.txt" })).toEqual(Ok("b.txt"));
	});

	it("callbacks spread onto the options infer rollback without annotations and roll back on Err", async () => {
		const client = new QueryClient();
		const users = keyed(["users"], { getUser, updateUser });
		const failing = keyed(["users"], {
			updateUser: async (_input: User): Promise<Result<User, SaveError>> =>
				Err({ name: "SaveError", message: "disk full" }),
		});
		await runQuery(client, query(users.getUser, "u1"));
		const optimistic = (write: typeof users.updateUser) =>
			new MutationObserver(client, {
				...mutation(write),
				onMutate: (input, { client }) => {
					const key = query(users.getUser, input.id).queryKey;
					const before = client.getQueryData(key);
					client.setQueryData(key, input);
					return { key, before };
				},
				onError: (error, _input, rollback, { client }) => {
					expectTypeOf(error).toEqualTypeOf<SaveError>();
					expectTypeOf(rollback?.before).toEqualTypeOf<User | undefined>();
					if (rollback) client.setQueryData(rollback.key, rollback.before);
				},
			});
		const renamed = { ...user, name: "Grace" };
		await optimistic(users.updateUser).mutate(renamed);
		expect<unknown>(
			client.getQueryData(query(users.getUser, "u1").queryKey),
		).toEqual(renamed);
		await optimistic(failing.updateUser)
			.mutate({ ...user, name: "Lost" })
			.catch(() => {});
		expect<unknown>(
			client.getQueryData(query(users.getUser, "u1").queryKey),
		).toEqual(renamed);
	});

	it("one MutationCache rule invalidates every read after any write and keeps the write pending until it settles", async () => {
		const gate = Promise.withResolvers<void>();
		const client = new QueryClient({
			mutationCache: new MutationCache({
				onSettled: async (
					_data,
					_error,
					_variables,
					_rollback,
					_mutation,
					{ client },
				) => {
					await gate.promise;
					await client.invalidateQueries();
				},
			}),
		});
		const users = keyed(["users"], { getUser, updateUser });
		const teams = keyed(["teams"], { list: listUsers });
		await runQuery(client, query(users.getUser, "u1"));
		await runQuery(client, query(teams.list));
		const pending = runMutation(client, mutation(users.updateUser), user);
		await Bun.sleep(0);
		expect(client.isMutating({ mutationKey: users.updateUser.key })).toBe(1);
		gate.resolve();
		expect(await pending).toEqual(Ok(user));
		expect(
			client.getQueryState(query(users.getUser, "u1").queryKey)?.isInvalidated,
		).toBe(true);
		expect(
			client.getQueryState(query(teams.list).queryKey)?.isInvalidated,
		).toBe(true);
	});

	it("a plain call skips the client, so the rule does not run", async () => {
		let settled = 0;
		const client = new QueryClient({
			mutationCache: new MutationCache({
				onSettled: () => {
					settled++;
				},
			}),
		});
		const users = keyed(["users"], { updateUser });
		await users.updateUser(user);
		expect(settled).toBe(0);
		await runMutation(client, mutation(users.updateUser), user);
		expect(settled).toBe(1);
	});

	it("a write's meta.invalidates narrows the rule to the keys it lists", async () => {
		const client = new QueryClient({
			mutationCache: new MutationCache({
				onSettled: (
					_data,
					_error,
					_variables,
					_rollback,
					settled,
					{ client },
				) =>
					client.invalidateQueries({
						predicate: (cached) =>
							(settled.meta?.invalidates as QueryKey[] | undefined)?.some(
								(queryKey) => matchQuery({ queryKey }, cached),
							) ?? true,
					}),
			}),
		});
		const users = keyed(["users"], { getUser, listUsers, updateUser });
		await runQuery(client, query(users.getUser, "u1"));
		await runQuery(client, query(users.listUsers));
		await runMutation(
			client,
			{
				...mutation(users.updateUser),
				meta: { invalidates: [users.listUsers.key] },
			},
			user,
		);
		expect(
			client.getQueryState(query(users.listUsers).queryKey)?.isInvalidated,
		).toBe(true);
		expect(
			client.getQueryState(query(users.getUser, "u1").queryKey)?.isInvalidated,
		).toBe(false);
		await runMutation(client, mutation(users.updateUser), user);
		expect(
			client.getQueryState(query(users.getUser, "u1").queryKey)?.isInvalidated,
		).toBe(true);
	});

	it("options callbacks survive observer reset while per-call callbacks depart", async () => {
		const client = new QueryClient();
		const gate = Promise.withResolvers<Result<User, SaveError>>();
		let shared = 0;
		let perCall = 0;
		const users = keyed(["users"], {
			updateUser: (_input: User) => gate.promise,
		});
		const observer = new MutationObserver(client, {
			...mutation(users.updateUser),
			onSuccess: () => {
				shared++;
			},
		});
		const unsubscribe = observer.subscribe(() => {});
		const pending = observer.mutate(user, {
			onSuccess: () => {
				perCall++;
			},
		});
		observer.reset();
		gate.resolve(Ok(user));
		await pending;
		unsubscribe();
		expect(shared).toBe(1);
		expect(perCall).toBe(0);
	});
});

describe("a function keyed elsewhere", () => {
	// A client that already knows each call's name, such as an RPC client, can
	// attach `key` itself.
	const seen: unknown[] = [];
	const call = async (
		input: { id: string },
		options?: { signal?: AbortSignal },
	): Promise<Result<User, NotFound>> => {
		seen.push(options?.signal);
		return Ok({ ...user, id: input.id });
	};
	const get = Object.assign(call, { key: ["remote", "get"] as const });

	it("is observed and run by the same helpers", async () => {
		const client = new QueryClient();
		const options = query(get, { id: "u9" });
		expectTypeOf(options.queryKey).toEqualTypeOf<
			DataTag<
				readonly ["remote", "get", [input: { id: string }]],
				User,
				NotFound
			>
		>();
		expect(await runQuery(client, options)).toEqual(Ok({ ...user, id: "u9" }));
		expect(seen[0]).toBeInstanceOf(AbortSignal);
		expect(await runMutation(client, mutation(get), { id: "u9" })).toEqual(
			Ok({ ...user, id: "u9" }),
		);
		expect(mutation(get).mutationKey).toEqual(["remote", "get"]);
	});
});

it("keeps required inputs that admit undefined and infers one-sided Results", () => {
	const api = keyed(["users"], {
		lookup: (id: string | undefined, _options?: { signal?: AbortSignal }) =>
			Ok(id ?? null),
		refuse: async () => Err(missing),
	});
	const client = new QueryClient();
	const options = query(api.lookup, undefined);
	expectTypeOf(client.getQueryData(options.queryKey)).toEqualTypeOf<
		string | null | undefined
	>();
	expectTypeOf<
		(typeof options.queryKey)[typeof dataTagErrorSymbol]
	>().toEqualTypeOf<never>();
	expectTypeOf(options.queryKey[2].length).toEqualTypeOf<0 | 1>();
	expect<unknown>(options.queryKey).toEqual(["users", "lookup", []]);
	const refusal = new MutationObserver(client, mutation(api.refuse));
	expectTypeOf(refusal.mutate).returns.toEqualTypeOf<Promise<never>>();
	expectTypeOf(
		refusal.getCurrentResult().error,
	).toEqualTypeOf<NotFound | null>();
	// @ts-expect-error undefined is a valid value, but callers must supply the argument
	query(api.lookup);
});

describe("type errors", () => {
	it("an unannotated wrapper cannot silently accept any input", () => {
		const users = keyed(["users"], { get: (id) => getUser(id) });
		expectTypeOf(users.get).parameters.toEqualTypeOf<[id: never]>();
		// @ts-expect-error annotate the input of a newly defined wrapper
		query(users.get, 123);
	});

	it("an input is required, optional or absent as the function declares", () => {
		const users = keyed(["users"], { getUser, listUsers, events, updateUser });
		query(users.events);
		query(users.events, { active: true });
		// @ts-expect-error a required input cannot be left out
		query(users.getUser);
		// @ts-expect-error a function with no input takes none
		query(users.listUsers, "u1");
		// @ts-expect-error the input is the function's own
		query(users.getUser, 5);
		void (() => {
			const observer = new MutationObserver(
				new QueryClient(),
				mutation(users.updateUser),
			);
			// @ts-expect-error required variables cannot be left out
			observer.mutate();
			// @ts-expect-error variables keep the input's type
			runMutation(new QueryClient(), mutation(users.updateUser), { id: 1 });
			// @ts-expect-error a function with one parameter takes no options
			mutation(users.updateUser, { signal: new AbortController().signal });
		});
	});

	it("rejects extra arguments and incompatible query options", () => {
		const users = keyed(["users"], {
			two: (_id: string, _name: string) => Ok(null),
			paged: (_term: string, _page?: number) => Ok(null),
			rest: (..._args: unknown[]) => Ok(null),
			third: (
				_id: string,
				_options?: { signal?: AbortSignal },
				_extra?: string,
			) => Ok(null),
		});
		// @ts-expect-error adapt two inputs to one object
		query(users.two, "u1");
		// @ts-expect-error adapt two inputs to one object
		mutation(users.two);
		// @ts-expect-error a query passes { signal } second, which is not a page number
		query(users.paged, "Ada");
		// @ts-expect-error unbounded rest arguments are refused
		query(users.rest, "a");
		// @ts-expect-error unbounded rest arguments are refused
		mutation(users.rest);
		// @ts-expect-error even an optional third argument has no place in a query
		query(users.third, "u1");
		// @ts-expect-error only an input and options can reach a mutation
		mutation(users.third);
	});
});
