---
"wellcrafted": minor
---

`JsonParseError` no longer stores the caught `SyntaxError`.

A wellcrafted error is plain JSON with a name and a message. Everything on it is JSON, so it can be logged, sent or stored exactly as it is. A caught value is not JSON (an `Error` serializes to `{}`), so `parseJson` now reads its message into `message` and leaves it behind.

**Breaking:** `JsonParseError` has no `cause` field. What the engine said is in `error.message`.

The docs and skills follow the same rule: a factory takes `cause: unknown` as an input, reads it with `extractErrorMessage`, and does not return it as a field.
