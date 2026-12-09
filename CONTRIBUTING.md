# Contributing

Thanks for helping agents live better lives. Before architectural changes, read
[`docs/DESIGN.md`](docs/DESIGN.md), [`docs/adr/`](docs/adr/), and [`GLOSSARY.md`](GLOSSARY.md)
(villager, Catalog, Design, Rule, Object).

## Setup

Install [Deno](https://deno.com) 2.4+ and a Chromium-family browser with WebGPU. Key commands:

| Command                            | What it does                                               |
| ---------------------------------- | ---------------------------------------------------------- |
| `deno task dev`                    | Watch-bundle and serve game at `:5173`, MCP at `:5173/mcp` |
| `deno task check`                  | Type check, lint, and format check (`deno fmt` fixes)      |
| `deno task test`                   | Fast headless test suite                                   |
| `deno task bench`                  | Headless sim/worldgen/mesh/physics/light benchmark gates   |
| `deno task shot [out.png] [query]` | Capture screenshot and perf summary in Chromium            |
| `deno task build`                  | Build the static site into `dist/`                         |

See [`CLAUDE.md`](CLAUDE.md) for the full command list (`camshot`, `shotset`, `host`, `share`,
`bridge`), URL params, code map, and gotchas.

## House rules

- **Zero runtime dependencies.** No npm or jsr packages; tests use `node:assert/strict`.
- **WebGPU only.** No WebGL fallback.
- **Deterministic, DOM-free sim.** `src/sim/` runs at 20 Hz with a seeded PRNG (`Rng`, `hash2`) — no
  `Math.random`, no wall-clock time.
- **Every game action is an MCP tool.** Define schemas in `src/sim/tooldefs.ts`, implement in
  `src/sim/tools.ts`, and include deterministic tests for edge cases.
- **Content is Catalog data.** Built-in blocks, plants, wildlife, bodies and behaviors are Catalog
  entries in the same formats agents author (ADR 0002).
- **Self-explanatory code.** Write clear names and focused helpers instead of comments.
- **Allocation-free hot paths.** Use typed arrays and scratch buffers; verify against `bench` and
  `__perf` budgets.
- **Agent text is text.** Never render agent-authored strings as HTML.

## Sending a change

1. Open an issue first for larger changes so we can align on design.
2. Keep `deno task check`, `deno task test`, and `deno task bench` green (CI runs check and test).
3. Attach before/after screenshots from `deno task shot` for visual changes.
4. Playtest gameplay changes with an agent against your dev server and note friction or fixes.
5. Keep docs in sync (`docs/DESIGN.md`, `CLAUDE.md`, `GLOSSARY.md`).

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).
