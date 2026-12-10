"""Reusable Naval Architecture CAD & PBR Material Library for Blender (4.0 through 5.x).

Coordinate convention inside Blender:
  1 unit = 1 metre
  +X = Bow, -X = Stern
  +Y = Port, -Y = Starboard
  +Z = Up, Z = 0 = Static Waterline (hull bottom rests at Z = -waterlineOffsetY)
"""
from __future__ import annotations

import json
import math
import os
from typing import Any, Sequence

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector


# ---------------------------------------------------------------------------
# Blender 4.0 - 5.x compatibility helpers
# ---------------------------------------------------------------------------

def set_auto_smooth(mesh: bpy.types.Mesh, angle_deg: float = 38.0) -> None:
    """Apply smooth shading + crisp crease angle safely on Blender 4.0 and 4.1+/5.x."""
    if hasattr(mesh, "shade_smooth"):
        mesh.shade_smooth()
    else:
        for poly in mesh.polygons:
            poly.use_smooth = True
    rad = math.radians(angle_deg)
    if hasattr(mesh, "set_sharp_from_angle"):
        mesh.set_sharp_from_angle(angle=rad)
    elif hasattr(mesh, "use_auto_smooth"):
        mesh.use_auto_smooth = True
        mesh.auto_smooth_angle = rad


def add_weighted_normal(obj: bpy.types.Object, apply_mod: bool = True) -> None:
    if obj.type != "MESH" or len(obj.data.polygons) == 0:
        return
    try:
        bpy.context.view_layer.objects.active = obj
        obj.select_set(True)
        wn = obj.modifiers.new("WeightedNormal", "WEIGHTED_NORMAL")
        wn.keep_sharp = True
        if apply_mod:
            bpy.ops.object.modifier_apply(modifier=wn.name)
    except Exception:
        pass


def fix_normals_and_volume(obj: bpy.types.Object) -> float:
    """Recalculate outward face normals; flip if signed volume is negative on closed shell."""
    if obj.type != "MESH" or len(obj.data.polygons) == 0:
        return 0.0
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    vol = 0.0
    for f in bm.faces:
        if len(f.verts) >= 3:
            v0 = f.verts[0].co
            for i in range(1, len(f.verts) - 1):
                vol += v0.dot(f.verts[i].co.cross(f.verts[i + 1].co))
    vol /= 6.0
    if vol < -1e-6:
        bmesh.ops.reverse_faces(bm, faces=bm.faces)
        vol = -vol
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()
    return float(vol)


def ensure_collection(name: str, parent: bpy.types.Collection | None = None) -> bpy.types.Collection:
    col = bpy.data.collections.get(name)
    if col is None:
        col = bpy.data.collections.new(name)
        target = parent or bpy.context.scene.collection
        target.children.link(col)
    return col


def link_to_collection(obj: bpy.types.Object, collection: bpy.types.Collection | str | None = None) -> None:
    if collection is None:
        target = bpy.context.scene.collection
    elif isinstance(collection, str):
        target = ensure_collection(collection)
    else:
        target = collection
    for c in list(obj.users_collection):
        c.objects.unlink(obj)
    target.objects.link(obj)


def safe_gltf_export(filepath: str, draco: bool = True, draco_level: int = 6, **extra_kwargs: Any) -> bool:
    """Export glTF/GLB filtering kwargs by RNA properties and falling back gracefully if Draco fails."""
    rna_keys = set(bpy.ops.export_scene.gltf.get_rna_type().properties.keys())
    base_kw: dict[str, Any] = {
        "filepath": filepath,
        "export_format": "GLB",
        "export_yup": True,
        "export_apply": True,
        "use_selection": False,
        "export_normals": True,
        "export_texcoords": True,
        "export_materials": "EXPORT",
        "export_extras": True,
        "export_cameras": False,
        "export_lights": False,
        "export_animations": False,
    }
    base_kw.update(extra_kwargs)

    def _run(use_draco: bool) -> None:
        kw = dict(base_kw)
        if "export_draco_mesh_compression_enable" in rna_keys:
            kw["export_draco_mesh_compression_enable"] = use_draco
            if use_draco and "export_draco_mesh_compression_level" in rna_keys:
                kw["export_draco_mesh_compression_level"] = draco_level
        filtered = {k: v for k, v in kw.items() if k in rna_keys}
        bpy.ops.export_scene.gltf(**filtered)

    if draco:
        try:
            _run(True)
            return True
        except Exception as exc:
            print(f"[boat_cad] Draco export failed ({exc}); retrying without Draco")
    _run(False)
    return False


def gltf_to_blender(xyz: Sequence[float]) -> Vector:
    return Vector((float(xyz[0]), -float(xyz[2]), float(xyz[1])))


def blender_to_gltf(xyz: Sequence[float]) -> list[float]:
    return [round(float(xyz[0]), 4), round(float(xyz[2]), 4), round(-float(xyz[1]), 4)]


# ---------------------------------------------------------------------------
# Curve & airfoil math
# ---------------------------------------------------------------------------

def pchip_interp(table: Sequence[tuple[float, float]] | tuple[Sequence[float], Sequence[float]], x: float) -> float:
    """Monotone cubic Hermite (PCHIP) interpolation. Table may be [(x, y), ...] or (xs, ys)."""
    if len(table) == 2 and not isinstance(table[0][0] if hasattr(table[0], "__len__") else None, (int, float)):
        pass
    if len(table) > 0 and isinstance(table[0], (list, tuple, np.ndarray)) and len(table[0]) == 2 and len(table) != 2:
        xs, ys = zip(*table)
    elif len(table) == 2 and hasattr(table[0], "__len__") and len(table[0]) > 2:
        xs, ys = table[0], table[1]
    else:
        xs, ys = zip(*table)  # type: ignore[arg-type]

    xs_arr = np.asarray(xs, dtype=float)
    ys_arr = np.asarray(ys, dtype=float)
    if len(xs_arr) == 1:
        return float(ys_arr[0])
    if xs_arr[-1] < xs_arr[0]:
        xs_arr = xs_arr[::-1]
        ys_arr = ys_arr[::-1]
    x = float(np.clip(x, xs_arr[0], xs_arr[-1]))
    h = np.diff(xs_arr)
    h = np.where(np.abs(h) < 1e-9, 1e-9, h)
    d = np.diff(ys_arr) / h
    m = np.zeros_like(ys_arr)
    for k in range(1, len(xs_arr) - 1):
        if d[k - 1] * d[k] > 0:
            w1 = 2 * h[k] + h[k - 1]
            w2 = h[k] + 2 * h[k - 1]
            m[k] = (w1 + w2) / (w1 / d[k - 1] + w2 / d[k])
    m[0] = d[0]
    m[-1] = d[-1]
    k = int(np.clip(np.searchsorted(xs_arr, x, side="right") - 1, 0, len(xs_arr) - 2))
    t = (x - xs_arr[k]) / h[k]
    h00 = 2 * t**3 - 3 * t**2 + 1
    h10 = t**3 - 2 * t**2 + t
    h01 = -2 * t**3 + 3 * t**2
    h11 = t**3 - t**2
    return float(h00 * ys_arr[k] + h10 * h[k] * m[k] + h01 * ys_arr[k + 1] + h11 * h[k] * m[k + 1])


def catmull_rom(ctrl_pts: Sequence[Sequence[float]], per_seg: int = 10) -> list[np.ndarray]:
    """Open Catmull-Rom spline sampling through control points."""
    P = [np.asarray(p, dtype=float) for p in ctrl_pts]
    if len(P) <= 1:
        return P
    P = [2 * P[0] - P[1]] + P + [2 * P[-1] - P[-2]]
    out: list[np.ndarray] = []
    for i in range(1, len(P) - 2):
        p0, p1, p2, p3 = P[i - 1], P[i], P[i + 1], P[i + 2]
        for k in range(per_seg):
            t = k / per_seg
            pt = 0.5 * (
                2 * p1
                + (-p0 + p2) * t
                + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t**2
                + (-p0 + 3 * p1 - 3 * p2 + p3) * t**3
            )
            out.append(pt)
    out.append(P[-2].copy())
    return out


def naca_section(
    n: int = 16,
    thickness: float = 0.12,
    camber: float = 0.0,
    camber_pos: float = 0.4,
) -> list[tuple[float, float]]:
    """Closed 4-digit NACA section with unit chord: xc=0 (rounded LE) .. xc=1 (sharp TE).
    Returns ordered closed perimeter points (xc, yc) going TE -> upper -> LE -> lower.
    """
    xs = [0.5 * (1.0 - math.cos(math.pi * k / n)) for k in range(n + 1)]
    upper: list[tuple[float, float]] = []
    lower: list[tuple[float, float]] = []
    for x in xs:
        yt = 5.0 * thickness * (
            0.2969 * math.sqrt(max(x, 0.0))
            - 0.1260 * x
            - 0.3516 * x**2
            + 0.2843 * x**3
            - 0.1036 * x**4
        )
        if camber != 0.0 and 0.0 < camber_pos < 1.0:
            if x < camber_pos:
                yc = camber / (camber_pos**2) * (2 * camber_pos * x - x**2)
                dyc = 2 * camber / (camber_pos**2) * (camber_pos - x)
            else:
                yc = camber / ((1 - camber_pos) ** 2) * ((1 - 2 * camber_pos) + 2 * camber_pos * x - x**2)
                dyc = 2 * camber / ((1 - camber_pos) ** 2) * (camber_pos - x)
            th = math.atan(dyc)
            upper.append((x - yt * math.sin(th), yc + yt * math.cos(th)))
            lower.append((x + yt * math.sin(th), yc - yt * math.cos(th)))
        else:
            upper.append((x, yt))
            lower.append((x, -yt))
    return list(reversed(upper)) + lower[1:-1]


# ---------------------------------------------------------------------------
# Mesh construction & lofting
# ---------------------------------------------------------------------------

def new_mesh_obj(
    name: str,
    verts: Sequence[Sequence[float]],
    faces: Sequence[Sequence[int]],
    uvs: Sequence[tuple[float, float]] | None = None,
    mats: Sequence[bpy.types.Material] | None = None,
    mat_idx: Sequence[int] | None = None,
    collection: bpy.types.Collection | str | None = None,
    parent: bpy.types.Object | None = None,
    sharp_deg: float = 38.0,
) -> bpy.types.Object:
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(map(float, v)) for v in verts], [], faces)
    me.validate()
    if uvs is not None and len(uvs) == len(verts):
        uvl = me.uv_layers.new(name="UVMap")
        for poly in me.polygons:
            for li in poly.loop_indices:
                uvl.data[li].uv = uvs[me.loops[li].vertex_index]
    for m in (mats or []):
        me.materials.append(m)
    if mat_idx is not None:
        for poly, mi in zip(me.polygons, mat_idx):
            poly.material_index = mi
    set_auto_smooth(me, sharp_deg)
    ob = bpy.data.objects.new(name, me)
    link_to_collection(ob, collection)
    if parent is not None:
        ob.parent = parent
    fix_normals_and_volume(ob)
    return ob


def loft_rings(
    rings: Sequence[Sequence[Sequence[float]]],
    close_ring: bool = True,
    cap_start: bool | str = True,
    cap_end: bool | str = True,
    u_vals: Sequence[float] | None = None,
    v_vals: Sequence[float] | None = None,
) -> tuple[list[tuple[float, float, float]], list[tuple[int, ...]], list[tuple[float, float]], list[int]]:
    nr = len(rings)
    n = len(rings[0])
    verts: list[tuple[float, float, float]] = []
    uvs: list[tuple[float, float]] = []
    faces: list[tuple[int, ...]] = []
    ring_seg_idx: list[int] = []

    for i, r in enumerate(rings):
        u = float(u_vals[i]) if u_vals is not None else i / max(nr - 1, 1)
        for j, p in enumerate(r):
            v = float(v_vals[j]) if v_vals is not None else j / max(n, 1)
            verts.append((float(p[0]), float(p[1]), float(p[2])))
            uvs.append((u, v))

    seg = n if close_ring else n - 1
    for i in range(nr - 1):
        for j in range(seg):
            a = i * n + j
            b = i * n + (j + 1) % n
            faces.append((a, b, b + n, a + n))
            ring_seg_idx.append(j)

    for cap, i, flip in ((cap_start, 0, True), (cap_end, nr - 1, False)):
        if cap == "ngon":
            ring = [i * n + j for j in range(n)]
            faces.append(tuple(ring[::-1]) if flip else tuple(ring))
            ring_seg_idx.append(-1)
        elif cap:
            c = len(verts)
            center = np.asarray(rings[i], dtype=float).mean(axis=0)
            verts.append((float(center[0]), float(center[1]), float(center[2])))
            uvs.append((0.0 if i == 0 else 1.0, 0.5))
            for j in range(n):
                a = i * n + j
                b = i * n + (j + 1) % n
                faces.append((c, b, a) if flip else (c, a, b))
                ring_seg_idx.append(-1)

    return verts, faces, uvs, ring_seg_idx


# ---------------------------------------------------------------------------
# Procedural hull, appendage, deck & rig CAD builders
# ---------------------------------------------------------------------------

def build_lofted_hull(
    name: str,
    loa: float,
    stations: dict[str, Sequence[float]],
    n_u: int = 56,
    n_side: int = 18,
    n_deck: int = 12,
    mat: bpy.types.Material | None = None,
    collection: bpy.types.Collection | str | None = "Hull",
    sharp_deg: float = 38.0,
) -> bpy.types.Object:
    """Loft a symmetric watertight hull from longitudinal station curves (u in [-1, 1]).

    Required keys in stations:
      u: [-1 .. +1] (stern .. bow)
      halfBreadth: half-beam (m) at each u
      keel: z (m) of keel / bustle bottom
      sheer: z (m) of sheer / deck edge
    Optional keys:
      chineHeight: z (m) of hard chine (default: 0.35 * (sheer - keel) above keel)
      chineBreadthFrac: fraction of halfBreadth at chine (default: 0.92)
      bustleWidth: half-width (m) of centreline bustle (default: 0.0)
      crown: deck camber rise (m) at centerline (default: 0.04)
      fullness: cross-section power exponent (default: 0.6)
      xOffset: longitudinal shift (default: 0.0)
    """
    us_tbl = list(stations["u"])
    x_off = float(stations.get("xOffset", 0.0))

    def _tbl(key: str, default: float) -> list[tuple[float, float]]:
        vals = stations.get(key)
        if vals is None:
            return [(u, default) for u in us_tbl]
        return list(zip(us_tbl, vals))

    t_hb = _tbl("halfBreadth", 1.0)
    t_keel = _tbl("keel", -0.3)
    t_sheer = _tbl("sheer", 0.9)
    t_chine_frac = _tbl("chineBreadthFrac", 0.92)
    t_bustle = _tbl("bustleWidth", 0.0)
    t_crown = _tbl("crown", 0.04)
    t_full = _tbl("fullness", 0.65)
    t_chine_z = stations.get("chineHeight")

    u_samples = np.linspace(-1.0, 1.0, n_u)
    rings: list[list[tuple[float, float, float]]] = []
    u_uvs: list[float] = []

    for u in u_samples:
        x = float(u * 0.5 * loa + x_off)
        hb = max(0.004, pchip_interp(t_hb, float(u)))
        zk = pchip_interp(t_keel, float(u))
        zs = max(zk + 0.02, pchip_interp(t_sheer, float(u)))
        cf = float(np.clip(pchip_interp(t_chine_frac, float(u)), 0.4, 1.05))
        bw = max(0.0, pchip_interp(t_bustle, float(u)))
        cr = max(0.0, pchip_interp(t_crown, float(u)))
        full = float(np.clip(pchip_interp(t_full, float(u)), 0.25, 1.5))
        if t_chine_z is not None:
            zc = float(np.clip(pchip_interp(list(zip(us_tbl, t_chine_z)), float(u)), zk + 0.01, zs - 0.01))
        else:
            zc = zk + 0.38 * (zs - zk)

        # Build half-section from keel (y=0, z=zk) -> chine -> sheer (y=hb, z=zs)
        # Port side (+Y) bottom-up starting strictly at centerline (y=0, z=zk) -> bustle -> chine -> sheer (y=hb, z=zs)
        port_side: list[tuple[float, float]] = []
        for k in range(n_side):
            s = k / (n_side - 1)
            if bw > 1e-4 and s < 0.16:
                tb = s / 0.16
                y = bw * tb
                z = zk + 0.10 * (zc - zk) * (tb ** 2.0)
            elif s < 0.55:
                s0 = 0.16 if bw > 1e-4 else 0.0
                z0_b = (zk + 0.10 * (zc - zk)) if bw > 1e-4 else zk
                t = (s - s0) / max(0.55 - s0, 1e-6)
                y = bw * (1.0 - t ** full) + (hb * cf) * (t ** full)
                z = z0_b + (zc - z0_b) * (t ** 1.35)
            else:
                t = (s - 0.55) / 0.45
                y = (hb * cf) * (1.0 - t) + hb * t
                z = zc + (zs - zc) * t
            port_side.append((y, z))

        # Deck from +hb -> -hb (excluding endpoints to avoid duplicates)
        deck_pts: list[tuple[float, float]] = []
        for k in range(1, n_deck):
            t = k / n_deck
            y = hb * (1.0 - 2.0 * t)
            z = zs + cr * math.sin(math.pi * t)
            deck_pts.append((y, z))

        # Starboard side top-down (excluding keel duplicate)
        stbd_side = [(-y, z) for (y, z) in reversed(port_side)][:-1]

        sec_yz = port_side + deck_pts + stbd_side
        ring = [(x, y, z) for (y, z) in sec_yz]
        rings.append(ring)
        u_uvs.append(0.5 * (float(u) + 1.0))

    # Build normalized V coords matching FoilLab livery UV layout:
    # port keel->deck (0.325..0.0), deck +hb->-hb (1.0..0.65), stbd deck->keel (0.65..0.325)
    v_port = [0.325 * (1.0 - k / (n_side - 1)) for k in range(n_side)]
    v_deck = [1.0 - 0.35 * (k / n_deck) for k in range(1, n_deck)]
    v_stbd = [0.65 - 0.325 * (k / (n_side - 1)) for k in range(n_side - 1)]
    v_vals = v_port + v_deck + v_stbd

    mats = [mat] if mat is not None else [mat_gelcoat(f"{name}_Gelcoat", (0.94, 0.95, 0.96))]
    verts, faces, uvs, _ = loft_rings(rings, close_ring=True, cap_start=True, cap_end=True, u_vals=u_uvs, v_vals=v_vals)
    return new_mesh_obj(name, verts, faces, uvs=uvs, mats=mats, collection=collection, sharp_deg=sharp_deg)


def build_swept_foil(
    name: str,
    path_pts: Sequence[Sequence[float]],
    chords: float | Sequence[float],
    thickness: float | Sequence[float] = 0.12,
    le_fraction: float = 0.35,
    camber: float = 0.0,
    rake_deg: float = 0.0,
    n_chord: int = 14,
    mat: bpy.types.Material | None = None,
    collection: bpy.types.Collection | str | None = "Appendages",
    sharp_deg: float = 42.0,
) -> bpy.types.Object:
    """Loft a hydrodynamic foil along 3D path points with rounded NACA leading edge facing +X bow."""
    pts = [np.asarray(p, dtype=float) for p in path_pts]
    n_span = len(pts)
    chord_arr = [float(chords)] * n_span if isinstance(chords, (int, float)) else [float(c) for c in chords]
    tc_arr = [float(thickness)] * n_span if isinstance(thickness, (int, float)) else [float(t) for t in thickness]

    rake_rad = math.radians(rake_deg)
    rings: list[list[tuple[float, float, float]]] = []
    for i, p in enumerate(pts):
        if i == 0:
            tan = pts[1] - pts[0]
        elif i == n_span - 1:
            tan = pts[-1] - pts[-2]
        else:
            tan = pts[i + 1] - pts[i - 1]
        tan = tan / max(float(np.linalg.norm(tan)), 1e-9)

        # Span thickness axis: perpendicular to both chord (+X) and span tangent
        fwd = np.array([math.cos(rake_rad), 0.0, -math.sin(rake_rad)], dtype=float)
        lat = np.cross(tan, fwd)
        if np.linalg.norm(lat) < 1e-6:
            lat = np.array([0.0, 1.0, 0.0], dtype=float)
        else:
            lat = lat / np.linalg.norm(lat)
        fwd = np.cross(lat, tan)
        fwd = fwd / max(float(np.linalg.norm(fwd)), 1e-9)

        c = max(0.01, chord_arr[i])
        sec = naca_section(n=n_chord, thickness=tc_arr[i], camber=camber)
        ring: list[tuple[float, float, float]] = []
        for xc, yc in sec:
            # xc=0 is LE (+X), xc=1 is TE (-X)
            dx = (le_fraction - xc) * c
            dy = yc * c
            w = p + fwd * dx + lat * dy
            ring.append((float(w[0]), float(w[1]), float(w[2])))
        rings.append(ring)

    mats = [mat] if mat is not None else [mat_carbon_fiber(f"{name}_Carbon")]
    verts, faces, uvs, _ = loft_rings(rings, close_ring=True, cap_start=True, cap_end=True)
    return new_mesh_obj(name, verts, faces, uvs=uvs, mats=mats, collection=collection, sharp_deg=sharp_deg)


def build_torpedo_bulb(
    name: str,
    center: Sequence[float],
    length: float = 1.4,
    radius: float = 0.08,
    n_x: int = 18,
    n_rad: int = 16,
    mat: bpy.types.Material | None = None,
    collection: bpy.types.Collection | str | None = "Appendages",
) -> bpy.types.Object:
    """Streamlined teardrop / Sears-Haack foil junction bulb oriented along +X bow."""
    cx, cy, cz = map(float, center)
    rings: list[list[tuple[float, float, float]]] = []
    thetas = [2 * math.pi * k / n_rad for k in range(n_rad)]
    for i in range(n_x):
        s = i / (n_x - 1)  # 0 (tail -X) .. 1 (nose +X)
        x = cx + (s - 0.45) * length
        # NACA-like thickness distribution with sharper tail and rounder nose
        u = 1.0 - s
        r = radius * max(0.02, 2.0 * (0.2969 * math.sqrt(max(u, 0.0)) - 0.126 * u - 0.3516 * u**2 + 0.2843 * u**3 - 0.1015 * u**4) / 0.10)
        if i == 0 or i == n_x - 1:
            r = radius * 0.04
        rings.append([(x, cy + r * math.cos(th), cz + r * math.sin(th)) for th in thetas])

    mats = [mat] if mat is not None else [mat_carbon_fiber(f"{name}_Carbon")]
    verts, faces, uvs, _ = loft_rings(rings, close_ring=True, cap_start=True, cap_end=True)
    return new_mesh_obj(name, verts, faces, uvs=uvs, mats=mats, collection=collection, sharp_deg=45.0)


def carve_cockpit_recess(
    hull_obj: bpy.types.Object,
    x0: float,
    x1: float,
    y0: float,
    y1: float,
    floor_z: float,
    top_z: float = 3.0,
    bevel_edge: float = 0.06,
    name: str = "CockpitCutter",
) -> bpy.types.Object:
    """Boolean-carve a clean recessed cockpit pod into hull_obj."""
    bm = bmesh.new()
    cx = 0.5 * (x0 + x1)
    cy = 0.5 * (y0 + y1)
    cz = 0.5 * (floor_z + top_z)
    sx = max(0.05, abs(x1 - x0))
    sy = max(0.05, abs(y1 - y0))
    sz = max(0.1, abs(top_z - floor_z))
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=(sx, sy, sz), verts=bm.verts)
    if bevel_edge > 0:
        vert_edges = [e for e in bm.edges]
        bmesh.ops.bevel(bm, geom=vert_edges, offset=min(bevel_edge, 0.35 * min(sx, sy)), segments=3, affect="EDGES")
    bmesh.ops.translate(bm, vec=(cx, cy, cz), verts=bm.verts)

    c_mesh = bpy.data.meshes.new(name)
    bm.to_mesh(c_mesh)
    bm.free()
    cutter = bpy.data.objects.new(name, c_mesh)
    bpy.context.scene.collection.objects.link(cutter)

    bpy.context.view_layer.objects.active = hull_obj
    hull_obj.select_set(True)
    mod = hull_obj.modifiers.new("CockpitBool", "BOOLEAN")
    mod.operation = "DIFFERENCE"
    mod.solver = "EXACT"
    mod.object = cutter
    bpy.ops.object.modifier_apply(modifier=mod.name)
    bpy.data.objects.remove(cutter, do_unlink=True)
    fix_normals_and_volume(hull_obj)
    return hull_obj


def build_mast(
    name: str,
    base_xyz: Sequence[float],
    height: float,
    chord_base: float = 0.28,
    chord_top: float = 0.14,
    thickness_ratio: float = 0.38,
    rake_deg: float = 2.0,
    mat: bpy.types.Material | None = None,
    collection: bpy.types.Collection | str | None = "Rig",
) -> bpy.types.Object:
    """Build a tapered aerodynamic D-section rotating mast from base_xyz upward."""
    bx, by, bz = map(float, base_xyz)
    rake_rad = math.radians(rake_deg)
    n_h = 10
    pts: list[tuple[float, float, float]] = []
    chords: list[float] = []
    tcs: list[float] = []
    for i in range(n_h):
        t = i / (n_h - 1)
        z = bz + t * height
        x = bx - math.sin(rake_rad) * (t * height)
        pts.append((x, by, z))
        chords.append(chord_base * (1 - 0.5 * t) + chord_top * (0.5 * t) if i < n_h - 1 else chord_top)
        tcs.append(thickness_ratio)
    m = mat or mat_carbon_fiber(f"{name}_Carbon")
    return build_swept_foil(name, pts, chords, tcs, le_fraction=0.35, mat=m, collection=collection, sharp_deg=45.0)


def build_bowsprit(
    name: str,
    x0: float,
    z0: float,
    r0: float,
    x1: float,
    z1: float,
    r1: float,
    y: float = 0.0,
    n_seg: int = 8,
    n_rad: int = 12,
    mat: bpy.types.Material | None = None,
    collection: bpy.types.Collection | str | None = "Hull",
) -> bpy.types.Object:
    """Build a tapered carbon bowsprit from (x0, y, z0) to (x1, y, z1)."""
    rings: list[list[tuple[float, float, float]]] = []
    for i in range(n_seg):
        t = i / (n_seg - 1)
        x = x0 + (x1 - x0) * t
        z = z0 + (z1 - z0) * t
        r = r0 + (r1 - r0) * t
        ring = [(x, y + r * math.cos(2 * math.pi * k / n_rad), z + r * math.sin(2 * math.pi * k / n_rad)) for k in range(n_rad)]
        rings.append(ring)
    verts, faces, uvs, _ = loft_rings(rings, close_ring=True, cap_start=True, cap_end=True)
    m = mat or mat_carbon_fiber(f"{name}_Carbon")
    return new_mesh_obj(name, verts, faces, uvs=uvs, mats=[m], collection=collection, sharp_deg=45.0)


def build_sail(
    name: str,
    luff_bottom: Sequence[float],
    luff_top: Sequence[float],
    clew: Sequence[float],
    head_aft: Sequence[float] | None = None,
    camber: float = 0.07,
    twin_skin: bool = False,
    n_u: int = 10,
    n_v: int = 14,
    mat: bpy.types.Material | None = None,
    collection: bpy.types.Collection | str | None = "Rig",
) -> bpy.types.Object:
    """Build a curved square-top or triangular sail with realistic aerodynamic draft."""
    lb = np.asarray(luff_bottom, dtype=float)
    lt = np.asarray(luff_top, dtype=float)
    cl = np.asarray(clew, dtype=float)
    ht = np.asarray(head_aft, dtype=float) if head_aft is not None else (lt + np.array([-0.15, 0.0, 0.0]))

    verts: list[tuple[float, float, float]] = []
    uvs: list[tuple[float, float]] = []
    faces: list[tuple[int, ...]] = []
    sides = [-1.0, 1.0] if twin_skin else [1.0]

    for s_idx, side in enumerate(sides):
        offset = s_idx * n_u * n_v
        for j in range(n_v):
            v = j / (n_v - 1)  # 0 foot .. 1 head
            luff_p = lb * (1 - v) + lt * v
            leech_p = cl * (1 - v) + ht * v
            chord = float(np.linalg.norm(leech_p - luff_p))
            for i in range(n_u):
                u = i / (n_u - 1)  # 0 luff .. 1 leech
                p = luff_p * (1 - u) + leech_p * u
                draft = side * camber * chord * math.sin(math.pi * (u ** 0.72)) * (0.4 + 0.6 * math.sin(math.pi * v))
                p_out = p + np.array([0.0, draft, 0.0])
                verts.append((float(p_out[0]), float(p_out[1]), float(p_out[2])))
                uvs.append((u, v))
        for j in range(n_v - 1):
            for i in range(n_u - 1):
                a = offset + j * n_u + i
                b = a + 1
                c = a + n_u + 1
                d = a + n_u
                faces.append((a, b, c, d) if side > 0 else (a, d, c, b))

    if twin_skin:
        # Stitch luff and leech edges together
        off1 = n_u * n_v
        for j in range(n_v - 1):
            # luff u=0
            a0, b0 = j * n_u, (j + 1) * n_u
            a1, b1 = off1 + j * n_u, off1 + (j + 1) * n_u
            faces.append((a0, b0, b1, a1))
            # leech u=n_u-1
            c0, d0 = j * n_u + (n_u - 1), (j + 1) * n_u + (n_u - 1)
            c1, d1 = off1 + j * n_u + (n_u - 1), off1 + (j + 1) * n_u + (n_u - 1)
            faces.append((c0, c1, d1, d0))

    m = mat or mat_sailcloth(f"{name}_Sailcloth")
    return new_mesh_obj(name, verts, faces, uvs=uvs, mats=[m], collection=collection, sharp_deg=60.0)


def build_catamaran_beam_and_tramp(
    x_fore: float,
    x_aft: float,
    hull_y_offset: float,
    z_beam: float,
    beam_chord: float = 0.45,
    beam_thick: float = 0.14,
    arch: float = 0.08,
    collection: bpy.types.Collection | str | None = "Deck",
) -> list[bpy.types.Object]:
    """Create twin airfoil crossbeams and a taut dark mesh trampoline between hulls."""
    created: list[bpy.types.Object] = []
    c_mat = mat_carbon_fiber("Beam_Carbon")
    for label, xb in (("Beam_Fore", x_fore), ("Beam_Aft", x_aft)):
        pts = []
        for k in range(11):
            t = -1.0 + 2.0 * (k / 10.0)
            y = t * (hull_y_offset + 0.12)
            z = z_beam + arch * (1.0 - t * t)
            pts.append((xb, y, z))
        created.append(build_swept_foil(label, pts, beam_chord, beam_thick / max(beam_chord, 0.1), mat=c_mat, collection=collection))

    # Trampoline mesh
    nu, nv = 12, 12
    verts: list[tuple[float, float, float]] = []
    uvs: list[tuple[float, float]] = []
    faces: list[tuple[int, ...]] = []
    for j in range(nv):
        v = j / (nv - 1)
        x = x_aft + 0.15 + (x_fore - x_aft - 0.30) * v
        for i in range(nu):
            u = i / (nu - 1)
            y = -hull_y_offset * 0.92 + (2 * hull_y_offset * 0.92) * u
            sag = -0.025 * math.sin(math.pi * u) * math.sin(math.pi * v)
            verts.append((x, y, z_beam - 0.02 + sag))
            uvs.append((u, v))
    for j in range(nv - 1):
        for i in range(nu - 1):
            a = j * nu + i
            faces.append((a, a + 1, a + nu + 1, a + nu))
    tramp_mat = mat_nonskid_deck("Trampoline_Mesh", rgb=(0.04, 0.045, 0.055), rough=0.88)
    created.append(new_mesh_obj("Trampoline", verts, faces, uvs=uvs, mats=[tramp_mat], collection=collection, sharp_deg=60.0))
    return created


def place_pivots(
    pivots_gltf: dict[str, Sequence[float]],
    parent: bpy.types.Object | None = None,
    loa: float = 10.0,
    collection: bpy.types.Collection | str | None = "Pivots",
) -> list[bpy.types.Object]:
    """Create or update FoilLab Pivot_* empties from glTF coordinates."""
    col = ensure_collection(collection) if isinstance(collection, str) else (collection or bpy.context.scene.collection)
    out: list[bpy.types.Object] = []
    for name, p_gltf in pivots_gltf.items():
        if len(p_gltf) != 3:
            continue
        loc = gltf_to_blender(p_gltf)
        existing = bpy.data.objects.get(name)
        if existing is not None and existing.type == "EMPTY":
            ob = existing
        else:
            ob = bpy.data.objects.new(name, None)
            link_to_collection(ob, col)
        ob.empty_display_type = "ARROWS"
        ob.empty_display_size = max(0.15, 0.05 * loa)
        if parent is not None:
            ob.parent = parent
        ob.location = loc
        out.append(ob)
    return out


# ---------------------------------------------------------------------------
# Realistic PBR Materials & Livery Painting
# ---------------------------------------------------------------------------

def _get_bsdf(mat: bpy.types.Material) -> bpy.types.Node:
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    if bsdf is None:
        bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    return bsdf


def _set_input(node: bpy.types.Node, names: Sequence[str], value: Any) -> None:
    for n in names:
        sock = node.inputs.get(n)
        if sock is not None:
            sock.default_value = value
            return


def mat_gelcoat(name: str, rgb: Sequence[float] = (0.94, 0.95, 0.96), rough: float = 0.14, coat: float = 0.85) -> bpy.types.Material:
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    bsdf = _get_bsdf(m)
    rgba = (float(rgb[0]), float(rgb[1]), float(rgb[2]), 1.0)
    _set_input(bsdf, ["Base Color"], rgba)
    _set_input(bsdf, ["Roughness"], rough)
    _set_input(bsdf, ["Metallic"], 0.0)
    _set_input(bsdf, ["Coat Weight", "Clearcoat"], coat)
    _set_input(bsdf, ["Coat Roughness", "Clearcoat Roughness"], 0.04)
    m.diffuse_color = rgba
    return m


def mat_metallic_paint(
    name: str,
    rgb: Sequence[float] = (0.55, 0.58, 0.62),
    metallic: float = 0.65,
    rough: float = 0.22,
    coat: float = 1.0,
) -> bpy.types.Material:
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    bsdf = _get_bsdf(m)
    rgba = (float(rgb[0]), float(rgb[1]), float(rgb[2]), 1.0)
    _set_input(bsdf, ["Base Color"], rgba)
    _set_input(bsdf, ["Metallic"], metallic)
    _set_input(bsdf, ["Roughness"], rough)
    _set_input(bsdf, ["Coat Weight", "Clearcoat"], coat)
    _set_input(bsdf, ["Coat Roughness", "Clearcoat Roughness"], 0.04)
    m.diffuse_color = rgba
    return m


def mat_carbon_fiber(
    name: str = "Carbon_Twill",
    base_rgb: Sequence[float] = (0.028, 0.030, 0.035),
    rough: float = 0.24,
    scale: float = 95.0,
) -> bpy.types.Material:
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    tex_coord = nt.nodes.new("ShaderNodeTexCoord")
    checker = nt.nodes.new("ShaderNodeTexChecker")
    checker.inputs["Scale"].default_value = scale
    c_dark = (float(base_rgb[0]), float(base_rgb[1]), float(base_rgb[2]), 1.0)
    c_light = (min(1.0, c_dark[0] * 1.9 + 0.012), min(1.0, c_dark[1] * 1.9 + 0.012), min(1.0, c_dark[2] * 1.9 + 0.014), 1.0)
    checker.inputs["Color1"].default_value = c_dark
    checker.inputs["Color2"].default_value = c_light
    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.05
    bump.inputs["Distance"].default_value = 0.002

    _set_input(bsdf, ["Roughness"], rough)
    _set_input(bsdf, ["Metallic"], 0.12)
    _set_input(bsdf, ["Coat Weight", "Clearcoat"], 0.75)
    _set_input(bsdf, ["Coat Roughness", "Clearcoat Roughness"], 0.06)

    nt.links.new(tex_coord.outputs["Object"], checker.inputs["Vector"])
    nt.links.new(checker.outputs["Color"], bsdf.inputs["Base Color"])
    nt.links.new(checker.outputs["Fac"], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    m.diffuse_color = c_dark
    return m


def mat_nonskid_deck(
    name: str = "Deck_Nonskid",
    rgb: Sequence[float] = (0.12, 0.13, 0.15),
    rough: float = 0.82,
) -> bpy.types.Material:
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    tex_coord = nt.nodes.new("ShaderNodeTexCoord")
    vor = nt.nodes.new("ShaderNodeTexVoronoi")
    vor.inputs["Scale"].default_value = 180.0
    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.18
    bump.inputs["Distance"].default_value = 0.004

    rgba = (float(rgb[0]), float(rgb[1]), float(rgb[2]), 1.0)
    _set_input(bsdf, ["Base Color"], rgba)
    _set_input(bsdf, ["Roughness"], rough)
    _set_input(bsdf, ["Metallic"], 0.0)

    nt.links.new(tex_coord.outputs["Object"], vor.inputs["Vector"])
    nt.links.new(vor.outputs["Distance"], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    m.diffuse_color = rgba
    return m


def mat_metal(name: str = "Stainless_Fittings", rgb: Sequence[float] = (0.78, 0.80, 0.82), rough: float = 0.25, metallic: float = 0.95) -> bpy.types.Material:
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    bsdf = _get_bsdf(m)
    rgba = (float(rgb[0]), float(rgb[1]), float(rgb[2]), 1.0)
    _set_input(bsdf, ["Base Color"], rgba)
    _set_input(bsdf, ["Metallic"], metallic)
    _set_input(bsdf, ["Roughness"], rough)
    m.diffuse_color = rgba
    return m


def mat_sailcloth(name: str = "Carbon_Sail", rgb: Sequence[float] = (0.06, 0.065, 0.075), rough: float = 0.42, alpha: float = 1.0) -> bpy.types.Material:
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    bsdf = _get_bsdf(m)
    rgba = (float(rgb[0]), float(rgb[1]), float(rgb[2]), 1.0)
    _set_input(bsdf, ["Base Color"], rgba)
    _set_input(bsdf, ["Roughness"], rough)
    _set_input(bsdf, ["Metallic"], 0.05)
    _set_input(bsdf, ["Alpha"], alpha)
    m.diffuse_color = rgba
    return m


def mat_image_pbr(
    name: str,
    basecolor_path: str,
    roughness_path: str | None = None,
    metallic: float = 0.0,
    rough: float = 0.22,
    coat: float = 0.7,
) -> bpy.types.Material:
    """Create a PBR material backed by packed livery PNG maps (compatible with glTF & BoatLit.shader)."""
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    _set_input(bsdf, ["Metallic"], metallic)
    _set_input(bsdf, ["Roughness"], rough)
    _set_input(bsdf, ["Coat Weight", "Clearcoat"], coat)
    _set_input(bsdf, ["Coat Roughness", "Clearcoat Roughness"], 0.04)

    if basecolor_path and os.path.isfile(basecolor_path):
        img = bpy.data.images.load(basecolor_path, check_existing=True)
        try:
            img.pack()
        except Exception:
            pass
        tex = nt.nodes.new("ShaderNodeTexImage")
        tex.image = img
        nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])

    if roughness_path and os.path.isfile(roughness_path):
        rimg = bpy.data.images.load(roughness_path, check_existing=True)
        try:
            rimg.colorspace_settings.name = "Non-Color"
        except Exception:
            pass
        try:
            rimg.pack()
        except Exception:
            pass
        rtex = nt.nodes.new("ShaderNodeTexImage")
        rtex.image = rimg
        nt.links.new(rtex.outputs["Color"], bsdf.inputs["Roughness"])

    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return m


def paint_hull_livery(
    out_basecolor: str,
    out_roughness: str | None = None,
    config: dict[str, Any] | None = None,
    size: int = 2048,
) -> tuple[str, str | None]:
    """Generate matching UV basecolor + roughness livery maps for build_lofted_hull's UV layout."""
    from PIL import Image, ImageDraw, ImageOps

    cfg = config or {}
    c_top = tuple(cfg.get("topside_rgb", (240, 243, 247)))
    c_bot = tuple(cfg.get("bottom_rgb", (18, 20, 24)))
    c_boot = tuple(cfg.get("boot_rgb", (0, 185, 230)))
    c_deck = tuple(cfg.get("deck_rgb", (16, 18, 22)))
    c_edge = tuple(cfg.get("deck_edge_rgb", (230, 234, 240)))

    flank = float(cfg.get("flank", 0.22))
    sh = round(0.325 * size)
    dh = size - 2 * sh

    def _draw_layer(is_color: bool) -> Image.Image:
        mode = "RGB" if is_color else "L"
        top_v = c_top if is_color else round(255 * float(cfg.get("rough_topside", 0.14)))
        bot_v = c_bot if is_color else round(255 * float(cfg.get("rough_bottom", 0.28)))
        boot_v = c_boot if is_color else round(255 * float(cfg.get("rough_boot", 0.16)))
        deck_v = c_deck if is_color else round(255 * float(cfg.get("rough_deck", 0.55)))
        edge_v = c_edge if is_color else round(255 * float(cfg.get("rough_edge", 0.22)))

        side = Image.new(mode, (size, sh), top_v)
        sd = ImageDraw.Draw(side)
        row = lambda f: (1.0 - f) * sh
        sd.rectangle([0, row(flank), size, sh], fill=bot_v)
        sd.rectangle([0, row(flank) - 0.015 * sh, size, row(flank) + 2], fill=boot_v)

        for poly_spec in cfg.get("stripes", []):
            pts = [(u * size, row(flank + (1.0 - flank) * t)) for u, t in poly_spec.get("points", [])]
            fill_v = tuple(poly_spec["rgb"]) if is_color else round(255 * float(poly_spec.get("rough", 0.18)))
            if len(pts) >= 3:
                sd.polygon(pts, fill=fill_v)

        stbd = side
        port = ImageOps.flip(side)

        deck = Image.new(mode, (size, dh), deck_v)
        dd = ImageDraw.Draw(deck)
        eb = round(0.05 * dh)
        dd.rectangle([0, 0, size, eb], fill=edge_v)
        dd.rectangle([0, dh - eb, size, dh], fill=edge_v)

        img = Image.new(mode, (size, size))
        img.paste(deck, (0, 0))
        img.paste(stbd, (0, dh))
        img.paste(port, (0, dh + sh))
        return img

    os.makedirs(os.path.dirname(os.path.abspath(out_basecolor)), exist_ok=True)
    _draw_layer(True).save(out_basecolor, optimize=True)
    if out_roughness:
        _draw_layer(False).save(out_roughness, optimize=True)
    return out_basecolor, out_roughness
