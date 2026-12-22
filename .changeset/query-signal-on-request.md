---
"wellcrafted": patch
---

Fix `query` cancelling a read whose function never asked for the signal. In 0.48.0 a keyed function's fetch was thrown away when its last observer left, and an in-flight `runQuery` could resolve with a `CancelledError`. The signal is now read only when the function reads it, so a function that ignores it runs to the end and fills the cache, as it did in 0.47.

`query(fn)` and `query(fn, undefined)` now share one cache entry, and keying a keyed function again gives it the new key's type.
