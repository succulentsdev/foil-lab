---
name: unity-safety-loop
description: Mandatory compile-and-verify loop and scene/prefab editing discipline for Unity. Applies to every C# edit.
---

# Unity Safety Loop

## Compile & Verify
- After editing any C# script, trigger and wait for Unity compilation, then read the Unity Console via MCP before moving to the next task.
- Fix every compile error and new warning you introduced before continuing. Do not stack edits on a broken build.

## Scene/Prefab Discipline
- Use the Unity MCP tools for GameObject and component wiring instead of raw text-editing `.unity` or `.prefab` YAML, so GUID and fileID references stay intact.
- Never delete or regenerate `.meta` files. Move/rename assets through Unity (or MCP), not the filesystem.
- Do not overwrite existing scripts or scenes unless asked.
