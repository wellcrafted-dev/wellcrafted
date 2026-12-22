---
"wellcrafted": minor
---

`defineErrors` now also refuses a field typed `any`, `object` or `{}`.

0.49.0 made a non-JSON field a compile error but let these three through, because their types say nothing about what the field holds. A field typed `any` could carry a caught value or a function straight past the check, at any depth.

**Breaking for types only:** give the field a real type. For parsed JSON, that is `JsonValue` from `wellcrafted/json`.

The check now looks six levels into a field and trusts anything deeper, so a type that contains itself, such as a tree, still compiles.
