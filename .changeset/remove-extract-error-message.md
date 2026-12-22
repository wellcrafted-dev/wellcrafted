---
"wellcrafted": minor
---

Remove `extractErrorMessage`.

It was renamed to `messageOf` in 0.50.0 and kept as a deprecated alias. The alias is gone, so there is one name.

**Breaking:** import `messageOf` from `wellcrafted/error` where you imported `extractErrorMessage`. The function is unchanged.
