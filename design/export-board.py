# SPDX-License-Identifier: AGPL-3.0-only
# Copyright (C) 2026 RS-Key contributors

"""Export the touchscreen board from the RS-Key landing page scene.

    blender --factory-startup --disable-autoexec -b display-board.blend \\
        --python design/export-board.py -- board.glb
    npx @gltf-transform/cli@4.5.1 weld board.glb welded.glb
    npx @gltf-transform/cli@4.5.1 simplify welded.glb simple.glb --ratio 0 --error 0.0003
    npx @gltf-transform/cli@4.5.1 meshopt simple.glb small.glb --level high \\
        --quantize-position 12 --quantize-normal 8
    gzip -9nc small.glb > src/models/display-board.glb.gz

One unit is 1 cm. The screen faces +Z and its top is at +Y. Each material becomes
one mesh, except for the display and the three buttons, which the page moves.
"""

import sys
from math import cos, pi, sin

import bpy
from mathutils import Matrix

out = sys.argv[sys.argv.index("--") + 1]

# The scene looks at the back of the board and uses millimeters.
TO_PAGE = Matrix.Diagonal((-0.1, 0.1, -0.1, 1))
NAMED = {
    "LCD - approve": "screen",
    "Cover glass": "glass",
    "Plastic latch.030": "button-boot",
    "Plastic latch.031": "button-reset",
    "Plastic latch.032": "button-wake",
}
# The large edges catch the light. A single chamfer is enough for everything else.
SMOOTH = {"Cover glass": 3, "Printed border": 2, "LCD carrier": 2, "Seal": 1}

SMALL = 4  # millimeters


def parts(collection):
    yield from collection.objects
    for child in collection.children:
        yield from parts(child)


def simplify(obj):
    if obj.type == "CURVE":
        curve = obj.data
        curve.resolution_u = min(curve.resolution_u, 3)
        curve.bevel_resolution = 0
        if curve.extrude < 0.01:
            curve.extrude = 0
        return
    for modifier in list(obj.modifiers):
        if modifier.type != "BEVEL":
            continue
        # One millimeter is at most seven pixels on the page, so the chamfers of small parts are invisible.
        if obj.name not in SMOOTH and max(obj.dimensions) < SMALL:
            obj.modifiers.remove(modifier)
        else:
            modifier.segments = SMOOTH.get(obj.name, 1)


def disc(points, sides=10):
    """A via is a hundredth of a millimeter high, so only its upper side is visible."""
    xs, ys, zs = zip(*points)
    x, y = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2
    radius = (max(xs) - min(xs)) / 2
    angles = [2 * pi * i / sides for i in range(sides)]
    ring = [(x + radius * cos(a), y + radius * sin(a), max(zs)) for a in angles]
    mesh = bpy.data.meshes.new("disc")
    mesh.from_pydata(ring, [], [tuple(range(sides))])
    return mesh


board = bpy.data.collections["Waveshare RP2350-Touch-LCD-2.8"]
objects = [o for o in parts(board) if o.type in ("MESH", "CURVE")]
objects.append(bpy.data.objects["LCD - approve"])
for obj in objects:
    simplify(obj)
graph = bpy.context.evaluated_depsgraph_get()

result = bpy.data.scenes.new("export")
groups = {}
for obj in objects:
    material = obj.material_slots[0].material
    if obj.type == "MESH" and obj.name.split(".")[0] in ("Via", "Substrate") and len(obj.data.polygons) == 38:
        mesh = disc([obj.matrix_world @ v.co for v in obj.data.vertices])
        mesh.materials.append(material)
        mesh.transform(TO_PAGE)
    else:
        mesh = bpy.data.meshes.new_from_object(
            obj.evaluated_get(graph), preserve_all_data_layers=True, depsgraph=graph
        )
        mesh.transform(TO_PAGE @ obj.matrix_world)
    name = NAMED.get(obj.name, material.name)
    copy = bpy.data.objects.new(name, mesh)
    result.collection.objects.link(copy)
    groups.setdefault(name, []).append(copy)

bpy.context.window.scene = result
total = 0
for name, copies in groups.items():
    with bpy.context.temp_override(
        active_object=copies[0], object=copies[0], selected_objects=copies, selected_editable_objects=copies
    ):
        if len(copies) > 1:
            bpy.ops.object.join()
    merged = copies[0]
    merged.name = merged.data.name = name
    merged.data.calc_loop_triangles()
    count = len(merged.data.loop_triangles)
    total += count
    print(f"{count:7} {name}")
print(f"{total:7} triangles")

bpy.ops.export_scene.gltf(
    filepath=out,
    export_format="GLB",
    use_active_scene=True,
    export_yup=False,
    export_apply=False,
    export_texcoords=False,
    export_tangents=False,
    export_materials="EXPORT",
    export_image_format="NONE",
    export_animations=False,
    export_cameras=False,
    export_lights=False,
)
