"""Parcels on the cortical surface
==============================

Show a film of parcel activity on the cortical *surface*, with the same
viewer as :code:`plot_parcels.py`.

A rendered surface montage is a 2D picture, and a 2D picture is a volume with a
single sagittal slice. We render the montage twice with nilearn (once shaded,
once with parcel labels as colors), wrap both pictures as one-slice volumes, and
feed them to the parcel pipeline, with :code:`view="sagittal"`. Nothing in
brainsprite is specific to surfaces.
"""

# %%
# Parcels on the surface
# ----------------------
# We project the 444 parcels of the BASC atlas on the pial surface of fsaverage
# (nearest neighbour, so that labels are never blended).
import json
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
from nibabel import Nifti1Image
from nilearn import datasets
from nilearn.datasets import load_fsaverage
from nilearn.image import load_img
from nilearn.plotting import plot_img_on_surf
from nilearn.surface import SurfaceImage

atlas = datasets.fetch_atlas_basc_multiscale_2015(resolution=444, version="sym")
atlas_img = load_img(atlas["maps"])
label_img = Nifti1Image(np.round(np.asarray(atlas_img.dataobj)).astype(np.int32), atlas_img.affine)

ijk = np.argwhere(np.asarray(label_img.dataobj) > 0)
xyz = ijk @ label_img.affine[:3, :3].T + label_img.affine[:3, 3]
parcel_index = np.asarray(label_img.dataobj)[tuple(ijk.T)] - 1
n_parcels = int(parcel_index.max()) + 1
assert n_parcels > 255, "we want labels that need two bytes"  # noqa: PLR2004
centers = np.array([xyz[parcel_index == i].mean(axis=0) for i in range(n_parcels)])

fsaverage = load_fsaverage("fsaverage5")
surf_labels = SurfaceImage.from_volume(
    fsaverage["pial"], label_img, interpolation="nearest_most_frequent"
)
vertex_labels = {
    hemi: np.round(np.asarray(surf_labels.data.parts[hemi])).astype(np.int64).ravel()
    for hemi in ("left", "right")
}
faces = {hemi: np.asarray(fsaverage["pial"].parts[hemi].faces) for hemi in ("left", "right")}
face_labels = {}
for hemi in ("left", "right"):
    tri = vertex_labels[hemi][faces[hemi]]
    # a face takes the majority label of its vertices (the first one if all differ)
    face_labels[hemi] = np.where(tri[:, 1] == tri[:, 2], tri[:, 1], tri[:, 0])

# %%
# Render the montage twice
# ------------------------
# The first render shows the curvature, the second one paints each face with
# its label encoded as a color (:code:`R = label & 255`, :code:`G = label >> 8`).
# Both use the same figure and camera, so they are pixel-aligned.
fig, axes = plot_img_on_surf(
    Nifti1Image(np.zeros((4, 4, 4), dtype=np.float32), np.eye(4)),
    surf_mesh="fsaverage5",
    views=["lateral", "medial"],
    hemispheres=["left", "right"],
    inflate=True,
    colorbar=False,
    threshold=1,
)
fig.set_size_inches(8, 6)
fig.set_dpi(100)
fig.patch.set_facecolor("black")
for ax in axes:
    ax.set_facecolor("black")


def grab(fig):
    """Render the figure and return the RGBA pixels."""
    fig.canvas.draw()
    return np.asarray(fig.canvas.buffer_rgba()).copy()


shaded = grab(fig)
gray = shaded[..., :3].astype(float).mean(axis=2)
# Tile the four views tightly: the subplots of the montage are far apart. Each
# view is cropped to its own box, and the boxes are put in a 2 x 2 grid (the same
# boxes are used for the labels). An empty band is kept on top: the viewer draws
# its title and colorbar there, and they should not hide the brains.
half_rows, half_cols = gray.shape[0] // 2, gray.shape[1] // 2
quadrants = [
    (slice(r, r + half_rows), slice(c, c + half_cols))
    for r in (0, half_rows)
    for c in (0, half_cols)
]
boxes = []
for quadrant in [quadrants[0], quadrants[1], quadrants[2], quadrants[3]]:
    rows, cols = np.nonzero(gray[quadrant] > 0)
    boxes.append(
        (
            slice(quadrant[0].start + rows.min(), quadrant[0].start + rows.max() + 1),
            slice(quadrant[1].start + cols.min(), quadrant[1].start + cols.max() + 1),
        )
    )
margin = 8
top = 40
cell_h = max(b[0].stop - b[0].start for b in boxes) + 2 * margin
cell_w = max(b[1].stop - b[1].start for b in boxes) + 2 * margin


def tile(image):
    """Put the cropped views of a montage picture in a tight 2 x 2 grid."""
    out = np.zeros((top + 2 * cell_h, 2 * cell_w) + image.shape[2:], dtype=image.dtype)
    for k, (rows, cols) in enumerate(boxes):
        piece = image[rows, cols]
        r0 = top + (k // 2) * cell_h + (cell_h - piece.shape[0]) // 2
        c0 = (k % 2) * cell_w + (cell_w - piece.shape[1]) // 2
        out[r0 : r0 + piece.shape[0], c0 : c0 + piece.shape[1]] = piece
    return out


gray = tile(gray)

# which hemisphere is in each panel: the faces of the collection are in mesh order
hemis = ["left", "right", "left", "right"]
for ax, hemi in zip(axes, hemis, strict=False):
    coll = ax.collections[0]
    lab = face_labels[hemi]
    assert len(coll.get_facecolors()) == len(lab)
    # the faces are painted in the order of the collection
    rgb = np.stack([lab & 255, lab >> 8, np.zeros_like(lab), np.full_like(lab, 255)], axis=1)
    rgb = rgb / 255.0
    coll.set_facecolors(rgb)
    coll.set_edgecolors(rgb)
    coll.set_antialiased(False)
    coll.set_shade(False) if hasattr(coll, "set_shade") else None
encoded = tile(grab(fig))
plt.close(fig)

decoded = encoded[..., 0].astype(np.int64) + (encoded[..., 1].astype(np.int64) << 8)
decoded[encoded[..., 2] != 0] = 0
decoded[decoded > n_parcels] = 0
print("parcel pixels:", int((decoded > 0).sum()), "of", decoded.size)

# %%
# One-slice volumes
# -----------------
# The picture becomes a volume with one sagittal slice: ``vol[0, y, z]`` is the
# pixel in column ``y`` and row ``H - 1 - z``.
height, width = gray.shape


def as_volume(image, dtype):
    """Wrap a picture as a single-slice volume."""
    vol = np.zeros((1, width, height), dtype=dtype)
    vol[0] = image[::-1].T
    return Nifti1Image(vol, np.eye(4))


bg_vol = as_volume(gray, np.float32)
label_vol = as_volume(decoded, np.int32)

# %%
# One value per parcel, for 20 time points: a wave traveling along the y axis.
n_frames = 20
phase = centers[:, 1] / 25.0
values = np.stack(
    [
        np.sin(phase - 2 * np.pi * t / n_frames) * (1 + centers[:, 2] / 120.0)
        for t in range(n_frames)
    ]
).round(3)
values[:, ::17] = np.nan

# %%
# The label sprite and the viewer
# -------------------------------
from brainsprite import save_label_sprite, viewer_substitute

labels_b64, info = save_label_sprite(label_vol, bg_img=bg_vol)
frames = values[:, info["labels"] - 1]
names = [f"BASC parcel {label}" for label in info["labels"]]

# the crosshair, in a parcel with a value (every 17th parcel is nan), near the
# middle of the left lateral view
label_data = np.asarray(label_vol.dataobj)[0]
cy, cz = width // 4, height * 3 // 4
valid = [
    (y, z)
    for y, z in zip(*np.nonzero(label_data), strict=False)
    if (label_data[y, z] - 1) % 17 != 0
]
y0, z0 = min(valid, key=lambda p: (p[0] - cy) ** 2 + (p[1] - cz) ** 2)
expected_label = int(np.searchsorted(info["labels"], label_data[y0, z0]) + 1)
assert np.isfinite(frames[7][expected_label - 1])

frame_0_data = np.zeros(label_vol.shape, dtype=np.float32)
frame_0_data[0] = np.nan_to_num(values[0])[np.maximum(label_data, 1) - 1] * (label_data > 0)
frame_0_img = Nifti1Image(frame_0_data, np.eye(4))

bsprite = viewer_substitute(
    view="sagittal",
    annotate=False,
    black_bg=True,
    dim=0,
    vmax=1.5,
    threshold=0.1,
    title="plot_surf_parcels",
    value=False,
    cut_coords=(1, y0 + 1, z0 + 1),
)
bsprite.fit(frame_0_img, bg_img=bg_vol)
assert bsprite.overlay_shape_ == info["shape"]

# %%
# The page
# --------
# The same template as the volume example. The parcel under the crosshair is
# outlined in white on the surface too.
import tempita

tr = 1.49
examples_dir = Path.cwd()
if examples_dir.name != "examples":
    examples_dir = examples_dir / "examples"
template = tempita.Template.from_filename(
    examples_dir / "viewer_parcels_template.html", encoding="utf-8"
)
data = {
    "frames": [[None if np.isnan(v) else float(v) for v in f] for f in frames],
    "nbLabels": len(info["labels"]),
    "names": names,
    "tr": tr,
    "expectedLabel": expected_label,
}
viewer = bsprite.transform(
    template,
    javascript="js",
    html="html",
    library="bsprite",
    namespace={
        "labels_b64": labels_b64,
        "data_json": json.dumps(data),
        "timeseries": True,
        "viewer_width": 600,
        "size_font": 0.04,
        "highlight_color": "#ffffff",
        "highlight_width": 2,
    },
    width=800,
    height=700,
)
viewer.save_as_html(examples_dir / "plot_surf_parcels.html")
viewer
