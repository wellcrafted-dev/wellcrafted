/**
 * The message of a caught value, whatever it turns out to be.
 *
 * A string `message` is returned as it is. Nothing else is guessed at: a
 * value without one is shown whole, as JSON, so nothing it says is dropped.
 *
 * Never throws: callers use it inside `catch` blocks, so a hostile value
 * (a throwing getter, a revoked Proxy, a cyclic array) falls back to
 * `String(error)` for an Error, JSON for anything else, then
 * `String(error)`, then `"[unprintable error]"`.
 *
 * @param error - The unknown error to extract a message from
 * @returns A string representation of the error
 */
export function messageOf(error: unknown): string {
	// Primitives: String() never throws for these, symbols included
	if (typeof error !== "object" && typeof error !== "function") {
		return String(error);
	}
	if (error === null) return "null";

	return (
		attempt(() => readMessage(error)) ??
		// An Error's own fields are not enumerable, so JSON would give "{}"
		attempt(() => (error instanceof Error ? String(error) : undefined)) ??
		attempt(() => JSON.stringify(error)) ??
		attempt(() => String(error)) ??
		"[unprintable error]"
	);
}

/** Returns the `message` of a plain or Error object when it is a string. */
function readMessage(error: object): string | undefined {
	if (typeof error !== "object" || Array.isArray(error)) return undefined;
	const { message } = error as { message?: unknown };
	return typeof message === "string" ? message : undefined;
}

/** Runs `read`, turning a throw into `undefined` so the next fallback runs. */
function attempt(read: () => string | undefined): string | undefined {
	try {
		return read();
	} catch {
		return undefined;
	}
}

/**
 * @deprecated Renamed to {@link messageOf}. This name will be removed in a
 * later release.
 */
export const extractErrorMessage = messageOf;
