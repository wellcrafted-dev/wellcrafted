---
"wellcrafted": minor
---

Remove `tapErr`.

It logged a failure in the middle of a promise chain, where the docs say to log once, at the top of the program. It also lost the error's type: after `.then(tapErr(log.warn))` the error was typed as any loggable error, so `error.name` no longer compiled.

**Breaking:** where you wrote `.then(tapErr(log.warn))`, read the Result and log it yourself:

```ts
const { data, error } = await work();
if (error) log.warn(error);
```

Or, where you passed the Result along:

```ts
const result = await work();
if (result.error) log.warn(result.error);
return result;
```
