"""Synced viewers
==============

Put two brainsprite viewers in one page, and keep their slices in sync:
clicking on one viewer moves the other one to the same slices.
"""

# %%
# We use the MNI template and a motor activation map, as in the
# `plot_stat_map <plot_stat_map.html>`_ tutorial.
from nilearn import datasets

anat = datasets.MNI152_FILE_PATH
stat_img = datasets.load_sample_motor_activation_image()

# %%
# We build two viewers: the anatomical scan alone, and the activation map on
# top of it. Each viewer needs its own ids for the canvas and the images, so
# that both can live in the same page. Both viewers use the same background,
# so their slices match voxel for voxel.
from brainsprite import viewer_substitute

cut_coords = [36, -27, 66]

bsprite_anat = viewer_substitute(
    canvas="viewer_anat",
    sprite="sprite_anat",
    sprite_overlay="overlay_anat",
    img_colorMap="colormap_anat",
    cmap="gray",
    symmetric_cmap=False,
    black_bg=True,
    threshold=None,
    title="anatomy",
    value=False,
    colorbar=False,
    cut_coords=cut_coords,
)
bsprite_anat.fit(anat, bg_img=anat)

bsprite_stat = viewer_substitute(
    canvas="viewer_stat",
    sprite="sprite_stat",
    sprite_overlay="overlay_stat",
    img_colorMap="colormap_stat",
    threshold=3,
    opacity=0.5,
    title="motor activation",
    value=False,
    cut_coords=cut_coords,
)
bsprite_stat.fit(stat_img, bg_img=anat)

# %%
# The template has one slot for each viewer. The ``onclick`` callback of each
# viewer passes its slices to the other viewer with ``setSlice``.
import tempita

template = tempita.Template("""<!DOCTYPE html>
<html lang="en">
<body>
  <div>{{ html_anat }}</div>
  <div>{{ html_stat }}</div>

  <script src="https://code.jquery.com/jquery-3.5.0.min.js"></script>
  <script>
    {{ bsprite }}
  </script>
  <script>
  var brainAnat, brainStat;
  $( window ).on('load', function() {
    brainAnat = brainsprite({{ js_anat }});
    brainStat = brainsprite({{ js_stat }});
    brainAnat.onclick = function () {
      brainStat.setSlice(brainAnat.numSlice);
    };
    brainStat.onclick = function () {
      brainAnat.setSlice(brainStat.numSlice);
    };
  });
  </script>
</body>
</html>
""")

# %%
# We fill the template with the code of both viewers. The library itself is
# only needed once.
viewer = bsprite_stat.transform(
    template,
    javascript="js_stat",
    html="html_stat",
    library="bsprite",
    namespace={
        "js_anat": bsprite_anat.javascript_,
        "html_anat": bsprite_anat.html_,
    },
    width=bsprite_stat.width_ + 20,
    height=2 * bsprite_stat.height_ + 40,
)

# %%
# Click on either viewer, and the other one follows.
viewer

# %%
from pathlib import Path

examples_dir = Path.cwd()
if examples_dir.name != "examples":
    examples_dir = examples_dir / "examples"
viewer.save_as_html(examples_dir / "plot_sync.html")
