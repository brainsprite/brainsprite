"""Statistical map viewer
======================

Generate a brainsprite viewer for an activation map with an anatomical
background, by populating an html template.
"""

# %%
# First fetch the MNI high-resolution template and a functional statistical map.
from nilearn import datasets

anat = datasets.MNI152_FILE_PATH

# one motor contrast map from NeuroVault
stat_img = datasets.load_sample_motor_activation_image()


# %%
# We are going to use the same template and instruction as in the
# `plot_anat <plot_anat.html>`_ tutorial. The defaults are set for a functional
# map, so there is not much to do. We still tweak a couple parameters to get a
# clean map:
#
#  * apply a threshold to get rid of small activation (:code:`threshold`),
#  * reduce the opacity of the overlay to see the underlying anatomy (:code:`opacity`)
#  * Put a title inside the figure (:code:`title`)
#  * manually specify the cut coordinates (:code:`cut_coords`)
from brainsprite import viewer_substitute

bsprite = viewer_substitute(
    threshold=3,
    opacity=0.5,
    title="plot_stat_map",
    cut_coords=[36, -27, 66],
    radiological=True,
)
bsprite.fit(stat_img, bg_img=anat)

# %%
# We can now open the template with tempita, and fill it with the required
# information. The parameters indicate which tempita names we used in the
# template for the javascript, html and library code, respectively.
from pathlib import Path

import tempita

examples_dir = Path.cwd()
if examples_dir.name != "examples":
    examples_dir = examples_dir / "examples"
file_template = examples_dir / "viewer_template.html"
template = tempita.Template.from_filename(file_template, encoding="utf-8")

# The viewer is wrapped in an iframe: ``width`` and ``height`` set its size
# in pixels (by default, the size of the viewer computed during ``fit``).
viewer = bsprite.transform(
    template,
    javascript="js",
    html="html",
    library="bsprite",
    width=800,
    height=360,
)

# %%
# In a Jupyter notebook, if ``view`` is the output of a cell, it will
# be displayed below the cell
viewer

# %%
# The following instruction can be used to save the viewer in a stand-alone,
# html document:
viewer.save_as_html(examples_dir / "plot_stat_map_radio.html")

# %%
# Let's also generate a non-radiological view of the image.

bsprite = viewer_substitute(
    threshold=3,
    opacity=0.5,
    title="plot_stat_map",
    cut_coords=[36, -27, 66],
    radiological=False,
)
bsprite.fit(stat_img, bg_img=anat)

viewer = bsprite.transform(
    template,
    javascript="js",
    html="html",
    library="bsprite",
    width=800,
    height=360,
)

#  %%
viewer

# %%
viewer.save_as_html(examples_dir / "plot_stat_map.html")

# %%
# By default the overlay is kept close to its native voxel size
# (:code:`res_overlay="overlay"`), and the browser interpolates it at display
# time, which makes for much smaller sprites. To resample the overlay on the grid
# of the background instead, use :code:`res_overlay="background"`.

bsprite = viewer_substitute(
    threshold=3,
    opacity=0.5,
    title="plot_stat_map",
    cut_coords=[36, -27, 66],
    radiological=False,
    res_overlay="background",
)
bsprite.fit(stat_img, bg_img=anat)

viewer = bsprite.transform(
    template,
    javascript="js",
    html="html",
    library="bsprite",
    width=800,
    height=360,
)
viewer.save_as_html(examples_dir / "plot_stat_map_background.html")

# %%
# A single slice can be shown instead of the three panels, with the ``view``
# parameter (``"sagittal"``, ``"coronal"`` or ``"axial"``). The slice is set by
# ``cut_coords``.

bsprite = viewer_substitute(
    threshold=3,
    opacity=0.5,
    title="plot_stat_map",
    cut_coords=[36, -27, 66],
    view="axial",
)
bsprite.fit(stat_img, bg_img=anat)

viewer = bsprite.transform(
    template,
    javascript="js",
    html="html",
    library="bsprite",
    width=bsprite.width_,
    height=bsprite.height_,
)

# %%
viewer.save_as_html(examples_dir / "plot_stat_map_axial.html")

# %%
# There are a lot more control one can use to modify the appearance of the
# brain viewer. Check the Python API for more information.
