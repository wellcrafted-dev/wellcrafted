---
"wellcrafted": patch
---

Fix `UnwrapOk<Result<T, never>>` so it keeps `T` without adding `null`. A successful `Ok(null)` no longer adds `null` to `UnwrapErr`.

Keyed queries and mutations use these same payload types. TypeScript now reports incompatible execution options against the function's parameters. Existing calls and cache keys stay the same.
