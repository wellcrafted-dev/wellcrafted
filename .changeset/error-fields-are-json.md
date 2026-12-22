---
"wellcrafted": minor
---

`defineErrors` now refuses a field that is not JSON.

A wellcrafted error is plain JSON with a name and a message, so it can be logged, sent or stored exactly as it is. That used to be a convention. It is now checked where a variant is defined: a field typed `unknown`, `Date`, a function, a class instance with methods, `bigint`, `symbol`, `Map` or a typed array no longer compiles, however deep it sits in the field.

```ts
const HttpError = defineErrors({
  // Before: compiled, and `cause` serialized to `{}`
  // Connection: ({ cause }: { cause: unknown }) => ({ message: "...", cause }),

  // Now: read the caught value into the message and leave it out
  Connection: ({ cause }: { cause: unknown }) => ({
    message: `Failed to connect: ${extractErrorMessage(cause)}`,
  }),
});
```

**Breaking:** a variant that returns a non-JSON field is a type error. Nothing changes at runtime.

- A caught value: read it with `extractErrorMessage` in the message and drop the field.
- A `Date`: store `date.toISOString()` or a number.
- Anything else: store the plain data you need from it.

Still allowed: optional fields (JSON leaves out `undefined`), nested objects and arrays, branded strings, and another wellcrafted error as a field. A field typed `any` is not checked.
