---
"wellcrafted": minor
---

`messageOf` reads `message` and nothing else.

It used to try six property names in turn: `message`, `error`, `description`, `title`, `reason`, `details`. That made the result hard to predict and dropped whatever sat beside the property it picked. A caught value without a string `message` is now shown whole, as JSON.

```ts
messageOf({ error: "invalid_grant", error_description: "Token expired" });
// before: "invalid_grant"
// now:    '{"error":"invalid_grant","error_description":"Token expired"}'
```

**Breaking:** a caught plain object that kept its text under `error`, `description`, `title`, `reason` or `details` now reads as JSON. An `Error`, a string, and any object with a string `message` read as before.
