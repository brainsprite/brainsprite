"""Synced viewers
==============

Put two brainsprite viewers in one page, and keep their slices in sync:
clicking on one viewer moves the other one to the same slices.
"""

# %%
# We use the MNI template and a motor activation map, as in the
# `plot_stat_map <plot_stat_map.html>`_ tutorial, as well as the gray matter
# probability map that comes with the MNI template.
from nilearn import datasets

anat = datasets.MNI152_FILE_PATH
gm_img = datasets.load_mni152_gm_template()
stat_img = datasets.load_sample_motor_activation_image()

# %%
# We build two viewers: the gray matter map and the activation map, both on
# top of the anatomical scan. Each viewer needs its own ids for the canvas and
# the images, so that both can live in the same page. Both viewers use the
# same background, so their slices match voxel for voxel. This matters because
# ``setSlice`` works with voxel indices: viewers built on different
# backgrounds would not land on the same location.
from brainsprite import viewer_substitute

cut_coords = [36, -27, 66]

bsprite_gm = viewer_substitute(
    canvas="viewer_gm",
    sprite="sprite_gm",
    sprite_overlay="overlay_gm",
    img_colorMap="colormap_gm",
    cmap="YlGn_r",
    symmetric_cmap=False,
    threshold=0.5,
    opacity=0.5,
    title="gray matter",
    cut_coords=cut_coords,
)
bsprite_gm.fit(gm_img, bg_img=anat)

bsprite_stat = viewer_substitute(
    canvas="viewer_stat",
    sprite="sprite_stat",
    sprite_overlay="overlay_stat",
    img_colorMap="colormap_stat",
    threshold=3,
    opacity=0.5,
    title="motor activation",
    cut_coords=cut_coords,
)
bsprite_stat.fit(stat_img, bg_img=anat)

# %%
# The template has one slot for each viewer. The ``onclick`` callback of each
# viewer passes its slices to the other viewer with ``setSlice``.
import tempita

template = tempita.Template("""<!DOCTYPE html>
<html lang="en">
<head>
  <style>
    /* stack the viewers without the gap left below inline elements */
    canvas { display: block; }
  </style>
</head>
<body>
  <div>{{ html_gm }}</div>
  <div>{{ html_stat }}</div>

  <script src="https://code.jquery.com/jquery-3.5.0.min.js"></script>
  <script>
    {{ bsprite }}
  </script>
  <script>
  var brainGm, brainStat;
  $( window ).on('load', function() {
    brainGm = brainsprite({{ js_gm }});
    brainStat = brainsprite({{ js_stat }});
    brainGm.onclick = function () {
      brainStat.setSlice(brainGm.numSlice);
    };
    brainStat.onclick = function () {
      brainGm.setSlice(brainStat.numSlice);
    };
  });
  </script>
</body>
</html>
""")

# %%
# We fill the template with the code of both viewers. The library itself is
# only needed once. The size of the page is set by hand, to fit the two
# viewers on top of each other.
viewer = bsprite_stat.transform(
    template,
    javascript="js_stat",
    html="html_stat",
    library="bsprite",
    namespace={
        "js_gm": bsprite_gm.javascript_,
        "html_gm": bsprite_gm.html_,
    },
    width=620,
    height=510,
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
