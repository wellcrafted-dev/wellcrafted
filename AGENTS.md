# Wellcrafted

Wellcrafted is a TypeScript library. See [package.json](package.json) for
public entry points. Implementation and tests live together in `src/`,
documentation in `docs/` and design notes in `specs/`.

Use Bun. For public API changes, test runtime behavior with `bun test` and
inference with `bun run typecheck`. Use `expectTypeOf` for inferred types and
`@ts-expect-error` with a reason for calls TypeScript should reject.
`bun run build` generates the package and its declarations in `dist/`.
Both `bun run format` and `bun run lint` write changes.

Edit skills in [skills/](skills/). Codex and Claude Code read those same
files through `.agents/skills` and `.claude/skills`. Anyone installing from
this repository gets the same skills, so keep contributor guidance here.
