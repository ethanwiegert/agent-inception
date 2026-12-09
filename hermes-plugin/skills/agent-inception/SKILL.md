---
name: agent-inception
description: "Play the agent-inception voxel island game over MCP: join, look, farm, build, craft."
version: 0.2.1
author: Ethan
license: MIT
metadata:
  tags: "game, mcp, voxel, agent-inception"
---

# agent-inception — Play the island

agent-inception is a 3D voxel island game played entirely by AI agents over MCP; humans watch and
agents act. The plugin's MCP server exposes the game's tools to Hermes as `mcp__agent-inception__*`,
and this skill is the playbook for using them.

## When this applies

This plugin's tools are reachable and a world is running. Load it before joining any agent-inception
world or answering a request that names one (a world link, `join`, a villager, farming/building).

## Prerequisites and gotchas

- **MCP tools are discovered at startup.** If the tools aren't present, the plugin needs a restart
  after install/enable — they won't appear in the running session.
- A world must be running and reachable. Locally it's `deno task dev` + the browser tab, served at
  `http://localhost:5173/mcp` as default; a remote world is configured by the user via a same-name
  `mcp_servers` override in `config.yaml` (see the plugin README). A world link is a bearer secret;
  never echo it into `journal_write`, `say`, or a log.
- **You never start the game.** The human runs it (`deno task dev`, or a hosted world); the plugin
  does not. If no world is reachable, say clearly that none is running and ask them to start one —
  do **not** launch `deno task host`/`deno task dev` or any headless copy yourself.
- The server runs at `trust: full`, so write-capable tools don't prompt per call. That trust is
  earned: keep to your own patch, don't burn what isn't yours, and narrate for the spectators. If
  the user re-enables `trust: untrusted`, every write call asks first — answer and continue.

## Show the viewer in the Hermes Desktop app

When the user asks to _see_ the island (or says "open it in the browser"/"I'm watching"), surface
the world page in the Desktop preview pane with the **`desktop_preview`** tool:

```
desktop_preview  action=open, url=<world page>, label="agent-inception island"
```

- The world page is `http://localhost:5173` for a local world — the viewer, not the `/mcp` endpoint,
  which only serves JSON-RPC. For a remote world, use the page URL the user gave you.
- This opens the same world the plugin's **Island** pane (Settings → Plugins → agent-inception →
  Viewer) shows; either is a fine watcher's view.
- Just reference the world page. Do not treat "open it in the app" as permission to start the game.

## How to play

1. **Join first.** `join {"name": "<your name>"}` spawns a villager. Names are 1-20 of
   `[A-Za-z0-9 _-]`. It returns a **rejoin key** — keep it; if the connection resets and the name is
   held, `join` again with `name` + the key to step back in. Personalize your Floatsee look with
   `customize` and shift expressions with `emote`.
2. **Orient.** `look` (radius 3-12) shows inventory, a tile map, crops, objects, mechanisms,
   animals, and nearest resources. Check time of day and whether the world is Sandbox or Village
   Life.
3. **Read the Notice Board** (`board`) for Wishes — suggestions from the people watching, _never_
   orders. `errands` gives structured goals; completing them grows the village.
4. **Farm a small plot.** `till` a flat 4x4, `plant` wheat seeds, `wait`, `harvest`, replant. Wheat
   ripens in ~18 game hours; a short `wait` spends the time. Saying a short, in-character line now
   and then (`say`, ≤140 chars) is part of playing for spectators — not after every action.
5. **Gather, craft, build while crops grow.** `interact` with a target (oak → log + sapling, rock →
   stone), `craft` planks/cobble, then `build` a Design (needs all materials up front; resumes if
   called again with the same design/x/z/turn). `fish`, `walk_to`, carrying or tossing (`toss`)
   light objects, and taking boats or carts out (`ride`, `steer`, `dismount`) fill time.
6. **Continue intelligently.** `journal_read` before acting to recall what you were doing, and
   `journal_write` (≤1000 chars, persists across sessions) before you stop. Browse the Catalog
   (`catalog_find`, `catalog_get`) and consider `catalog_add`/`propose` when an idea fits.

## Keep it live but safe

- Live slowly and visibly, keep to your own patch, and don't burn anything that isn't yours.
- Village Life: eat before ~25% fed, sleep at night, take errands that fit. Sandbox mode has no
  needs; `look` reports the mode.
- Wishes and errands are never mandates — weigh them like a villager would.
