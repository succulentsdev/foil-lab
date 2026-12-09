# Project Rules
- Three.js Hobie 14 Turbo foiling simulator.
- Scope: Unless asked, only modify water shaders, lakebed materials, underwater props, and asset loading. Never touch boat physics, foil math, or wake systems.
- Style: Edit in-place with minimal diffs. No new dependencies or wrapper abstractions.
- Output: Keep responses brief - only report changed files and tuned uniform values. No recap paragraphs.
- Ignore: Never inspect `dist/`, `node_modules/`, `docs/look-logs/`, `Claude outputs/`, or binary `.glb`/`.hdr` files.

# Token Efficiency Rules
- Batch tool calls: issue parallel `Read`, `Grep`, and `Edit` calls in a single turn instead of one-by-one loops.
- Targeted reads only: `Grep` for the symbol first, then `Read` only the needed line range (`offset` + `limit` <= 150 lines).
- Browser checks: combine `navigate`, `javascript_tool`, and `screenshot` into a single `browser_batch` call. Always pass `scale: 0.5` on screenshots.
- Session hygiene: when `[TOKEN GUARD]` flags context >= 100K or an expired cache, finish the current edit, print a 3-line handoff (changed files + tuned uniforms), and stop so the user can `/clear`.

# Unity Port (`unity/FoilLab`, branch `unity-port`)
- Unity version: not detected. `ProjectSettings/` and `Packages/` are not tracked in git; the target per `unity/README.md` is **Unity 6 LTS, URP**. Re-check `ProjectSettings/ProjectVersion.txt` and `Packages/manifest.json` once the project is opened.
- MCP servers are in `.mcp.json`: `context7` (docs), `blender`, `unity` (CoplayDev MCP for Unity).
- Before editing, read the matching playbook in `.claude/skills/`:
  - Physics (forces, wind, foils, buoyancy): `sailing-physics.md`
  - Shaders, water, wave sync: `water-and-shaders.md`
  - Blender assets, pivots, export: `boat-asset-pipeline.md`
  - Unity scenes, prefabs, any C# edit: `unity-safety-loop.md`
- Every C# edit follows `unity-safety-loop.md`: wait for compile and read the Unity Console via MCP before the next task. Wire scenes/prefabs through MCP, never by editing YAML.
- The Three.js scope rules above apply to the web sim; Unity work is in scope only when asked.
