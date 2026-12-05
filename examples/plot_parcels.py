"""Parcel overlay
==============

Show a different value for each parcel of a brain parcellation, and recolour
the parcels from a list of values in the browser, without regenerating any
image. Hundreds of parcels, many time points: only the parcel *labels* are
stored as an image, the values are plain numbers.

The viewer is made of three pieces:

 * a label sprite, written with :code:`save_label_sprite`,
 * the usual brainsprite background and colormap, from :code:`viewer_substitute`,
 * the javascript function :code:`brainspriteParcels`, which paints the
   parcels from a list of values, and tells which parcel is under the crosshair.
"""

# %%
# A parcellation
# --------------
# We cut the grey matter mask of the MNI152 template in cubes of 12 mm, which
# gives a few hundred parcels. Any volume of integer labels would do.
import json
from pathlib import Path

import numpy as np
from nibabel import Nifti1Image
from nilearn import datasets
from nilearn.image import resample_img

anat = datasets.MNI152_FILE_PATH
mask = datasets.load_mni152_gm_mask(resolution=2)
mask_data = np.asarray(mask.dataobj) > 0

ijk = np.argwhere(mask_data)
xyz = ijk @ mask.affine[:3, :3].T + mask.affine[:3, 3]
cubes = np.floor(xyz / 12).astype(int)
_, parcel_index = np.unique(cubes, axis=0, return_inverse=True)
parcel_index = parcel_index.ravel()
n_parcels = int(parcel_index.max()) + 1
assert n_parcels > 255, "we want labels that need two bytes"

label_data = np.zeros(mask.shape, dtype=np.int32)
label_data[tuple(ijk.T)] = parcel_index + 1
label_img = Nifti1Image(label_data, mask.affine)
centers = np.array([xyz[parcel_index == i].mean(axis=0) for i in range(n_parcels)])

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
# some parcels have no value (nan), the viewer shows them as transparent
values[:, ::17] = np.nan

# %%
# The label sprite
# ----------------
# :code:`save_label_sprite` resamples the labels (nearest neighbour) to the
# field of view of the background, and renumbers the labels from 1.
# A parcel can disappear in the resampling, hence :code:`info["labels"]`
# which gives the source label of each stored label.
from brainsprite import save_label_sprite, viewer_substitute

radiological = False
labels_b64, info = save_label_sprite(label_img, bg_img=anat, radiological=radiological)
frames = values[:, info["labels"] - 1]

# %%
# The background and the colormap
# -------------------------------
# We let :code:`viewer_substitute` build the background, the colormap and the
# parameters of the viewer, from the first time point. The statistical overlay
# it generates is not used.
frame_0 = np.nan_to_num(values[0])[parcel_index]
frame_0_data = np.zeros(mask.shape)
frame_0_data[tuple(ijk.T)] = frame_0
frame_0_img = Nifti1Image(frame_0_data, mask.affine)

# put the crosshair in a parcel, at the center of one of the cubes
# (a parcel with a value: values are nan for every 17th parcel)
order = np.argsort(((centers - [-30, -10, 20]) ** 2).sum(axis=1))
target = next(int(i) for i in order if i % 17 != 0)
inside = xyz[parcel_index == target]
cut_coords = [
    float(c) for c in inside[np.argmin(((inside - inside.mean(axis=0)) ** 2).sum(axis=1))]
]

bsprite = viewer_substitute(
    vmax=1.5,
    threshold=0.1,
    title="plot_parcels",
    cut_coords=cut_coords,
    radiological=radiological,
)
bsprite.fit(frame_0_img, bg_img=anat)
assert bsprite.overlay_shape_ == info["shape"]

# %%
# The parcel under the crosshair, computed here to check the viewer.
shape_bg = np.array(bsprite.bg_shape_)
shape_ov = np.array(info["shape"])
# (the viewer starts at the voxel index minus one, rounded)
cut = np.round(np.array(bsprite.cut_slices_) - 1).astype(int)
cut_ov = np.minimum(shape_ov - 1, np.floor((cut + 0.5) * shape_ov / shape_bg).astype(int))
label_resampled = np.asarray(
    resample_img(
        label_img,
        target_affine=info["affine"],
        target_shape=info["shape"],
        interpolation="nearest",
        force_resample=True,
        copy_header=True,
    ).dataobj
)
expected_label = int(np.searchsorted(info["labels"], label_resampled[tuple(cut_ov)]) + 1)
assert label_resampled[tuple(cut_ov)] > 0, "the crosshair is not in a parcel"
assert np.isfinite(frames[7][expected_label - 1])

# %%
# The page
# --------
# The template holds the label sprite, a slider over the time points, and a
# readout of the parcel under the crosshair.
import tempita

examples_dir = Path.cwd()
if examples_dir.name != "examples":
    examples_dir = examples_dir / "examples"
template = tempita.Template.from_filename(
    examples_dir / "viewer_parcels_template.html", encoding="utf-8"
)
data = {
    "frames": [[None if np.isnan(v) else float(v) for v in f] for f in frames],
    "nbLabels": len(info["labels"]),
    "expectedLabel": expected_label,
}
viewer = bsprite.transform(
    template,
    javascript="js",
    html="html",
    library="bsprite",
    namespace={"labels_b64": labels_b64, "data_json": json.dumps(data)},
    width=800,
    height=400,
)
viewer.save_as_html(examples_dir / "plot_parcels.html")
viewer
