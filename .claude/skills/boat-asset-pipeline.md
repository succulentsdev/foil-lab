---
name: boat-asset-pipeline
description: Pivot, hierarchy and Blender-to-Unity export rules for boat assets. Read before editing Blender assets, boat prefabs or rigging.
---

# Boat Asset Pipeline

## Pivot & Hierarchy Rules
- Hull origin at the waterline / center of mass.
- Rudder pivot on the pintle axis.
- Mast, boom and sail pivots at the gooseneck, so C# rotations work without offset hacks.
- Keep a clean parent chain (hull > mast > boom > sail; hull > rudder). No non-uniform scale on any node.

## Blender -> Unity Export
- Scale `1.0` (unit scale 1 m), all transforms applied (Ctrl+A: rotation and scale).
- `+Z` forward alignment in the exported result; verify in Unity, not just in Blender.
- Clean normals (recalculate outside, no flipped faces, no loose geometry).
- Prefer compound primitive colliders (box/capsule/sphere) over high-poly mesh colliders.
- Inspect and export through the Blender MCP; do not hand-edit exported binary files.
