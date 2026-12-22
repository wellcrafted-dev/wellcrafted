---
"wellcrafted": minor
---

Rename `extractErrorMessage` to `messageOf`.

It reads the message of a caught value inside an error's message template, so the shorter name reads better where it is used:

```ts
const HttpError = defineErrors({
  Connection: ({ url, cause }: { url: string; cause: unknown }) => ({
    message: `Failed to connect to ${url}: ${messageOf(cause)}`,
    url,
  }),
});
```

`extractErrorMessage` still works and is the same function. It is marked `@deprecated` and will be removed in a later release, so switch the import when convenient:

```ts
import { messageOf } from "wellcrafted/error";
```
