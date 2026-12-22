---
name: patterns
description: "Design a service that returns Wellcrafted Results. Use when deciding where to catch exceptions, how to distinguish a missing record from a failed read, or when to pass an error through."
---

# Services that return Results

Start with what the caller can do. A missing user might send someone to
sign-up. A failed lookup might show a retry button. Give those outcomes
different names so the caller can decide without parsing a message.

```ts
import { defineErrors, messageOf } from 'wellcrafted/error';
import { Err, Ok, tryAsync } from 'wellcrafted/result';

type User = { id: string; name: string };
type Database = { findUser(id: string): Promise<User | null> };

const UserError = defineErrors({
  LookupFailed: ({ id, cause }: { id: string; cause: unknown }) => ({
    message: `Could not look up user ${id}: ${messageOf(cause)}`,
    id,
  }),
  NotFound: ({ id }: { id: string }) => ({
    message: `No user with ID ${id}`,
    id,
  }),
});

export function createUsers(db: Database) {
  return {
    async get(id: string) {
      const { data: user, error } = await tryAsync({
        try: () => db.findUser(id),
        catch: (cause) => UserError.LookupFailed({ id, cause }),
      });
      if (error) return Err(error);
      if (user === null) return UserError.NotFound({ id });
      return Ok(user);
    },
  };
}
```

Capture the shared database once in `createUsers(db)`. Pass the value that
changes on each call to `users.get(id)`.

Catch exceptions where they enter the service. Here `messageOf` reads the
cause inside the error factory, so the returned error contains only JSON.
A factory already returns an `Err`. Destructuring gives you the error inside
it, so use `Err(error)` to pass it on.

If the underlying function already returns the Result your caller needs,
return it directly. Introduce a new error only when it tells the caller
something useful.
