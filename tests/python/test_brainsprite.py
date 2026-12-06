"""Test for brainsprite."""

import os
import sys
import warnings
from pathlib import Path

import numpy as np
import pytest
import tempita
from nibabel import Nifti1Image
from nilearn import datasets, image
import tempita
from nilearn.image import get_data, new_img_like

from brainsprite import brainsprite as bp
from brainsprite import viewer as bp_viewer


def _simulate_img(affine=None):
    """Simulate data with one "spot"
    Returns: img, data.
    """
    if affine is None:
        affine = np.eye(4)
    data = np.zeros([8, 8, 8])
    data[4, 4, 4] = 1
    img = Nifti1Image(data, affine)
    return img, data


def _check_affine(affine):
    """Check positive, isotropic, near-diagonal affine."""
    assert affine[0, 0] == affine[1, 1]
    assert affine[2, 2] == affine[1, 1]
    assert affine[0, 0] > 0

    a, _ = image.resampling.to_matrix_vector(affine)
    assert np.all((np.abs(a) > 0.001).sum(axis=0) == 1), (
        "the affine transform was not near-diagonal"
    )


def test_data_to_sprite():
    # Simulate data and turn into sprite
    data = np.zeros([8, 8, 8])
    data[2:6, 2:6, 2:6] = 1
    sprite = bp._data_to_sprite(data)

    # Generate ground truth for the sprite
    z = np.zeros([8, 8])
    zr = np.zeros([2, 8])
    cr = np.tile(np.array([[0, 0, 1, 1, 1, 1, 0, 0]]), [4, 1])
    c = np.concatenate((zr, cr, zr), axis=0)
    gtruth = np.concatenate(
        (
            np.concatenate((z, z, c), axis=1),
            np.concatenate((c, c, c), axis=1),
            np.concatenate((z, z, z), axis=1),
        ),
        axis=0,
    )

    assert sprite.shape == gtruth.shape, "shape of sprite not as expected"
    assert (sprite == gtruth).all(), "simulated sprite not as expected"


def test_threshold_data():
    data = np.arange(-3, 4)

    # Check that an 'auto' threshold leaves at least one element
    data_t, mask, _ = bp._threshold_data(data, threshold="auto")
    gtruth_m = np.array([False, True, True, True, True, True, False])
    gtruth_d = np.array([-3, 0, 0, 0, 0, 0, 3])
    assert (mask == gtruth_m).all()
    assert (data_t == gtruth_d).all()

    # Check that threshold=None keeps everything
    data_t, mask, _ = bp._threshold_data(data, threshold=None)
    assert np.all(np.logical_not(mask))
    assert np.all(data_t == data)

    # Check positive threshold works
    data_t, mask, _ = bp._threshold_data(data, threshold=1)
    gtruth = np.array([False, False, True, True, True, False, False])
    assert (mask == gtruth).all()

    # Check 0 threshold works
    data_t, mask, _ = bp._threshold_data(data, threshold=0)
    gtruth = np.array([False, False, False, True, False, False, False])
    assert (mask == gtruth).all()

    # Check that overly lenient threshold returns array
    data = np.arange(3, 10)
    data_t, mask, _ = bp._threshold_data(data, threshold=2)
    gtruth = np.full(7, False)
    assert (mask == gtruth).all()


def test_save_sprite():
    """This test covers _save_sprite."""
    # Generate simple simulated data with one "spot"
    img, _ = _simulate_img()
    mask, img, _, _ = bp._mask_stat_map(img, threshold=None)

    # Generate the sprite
    sprite_base64 = bp._save_sprite(img, vmin=0, vmax=1, mask=mask, format="png")

    # Check the sprite is correct
    assert sprite_base64.startswith("iVBORw0KG")
    if sys.platform == "darwin" or os.name == "nt":
        assert sprite_base64.endswith("AAASUVORK5CYII=")
    else:
        assert sprite_base64.endswith("ABJRU5ErkJggg==")


def _decode_png(sprite_base64):
    """Decode a base64 PNG into a PIL image."""
    from base64 import b64decode
    from io import BytesIO

    from PIL import Image

    return Image.open(BytesIO(b64decode(sprite_base64)))


def test_save_sprite_palette():
    """A palette sprite looks like the RGBA one, and masked pixels are transparent."""
    img, _ = _simulate_img()
    mask, img, _, _ = bp._mask_stat_map(img, threshold=0.5)
    kwargs = {"vmin": 0, "vmax": 1, "cmap": "gray", "format": "png"}

    # No mask: exactly the same colors as the RGBA encoding (256 levels both ways).
    rgba = np.asarray(_decode_png(bp._save_sprite(img, **kwargs)).convert("RGBA"), dtype=int)
    indexed = _decode_png(bp._save_sprite(img, palette=True, **kwargs))
    assert indexed.mode == "P"
    assert (np.asarray(indexed.convert("RGBA"), dtype=int) == rgba).all()

    # With a mask: masked pixels are transparent, the others match (the top level is merged
    # into the one below, so at most one gray level apart).
    rgba = np.asarray(
        _decode_png(bp._save_sprite(img, mask=mask, **kwargs)).convert("RGBA"), dtype=int
    )
    indexed = _decode_png(bp._save_sprite(img, mask=mask, palette=True, **kwargs))
    assert indexed.mode == "P"
    indexed = np.asarray(indexed.convert("RGBA"), dtype=int)
    transparent = rgba[..., 3] == 0
    assert transparent.any()
    assert (indexed[..., 3] == 0)[transparent].all()
    assert (indexed[..., 3] == 255)[~transparent].all()
    assert np.abs(indexed[..., :3] - rgba[..., :3])[~transparent].max() <= 1

    with pytest.raises(ValueError, match="palette"):
        bp._save_sprite(img, palette=True, vmin=0, vmax=1, format="jpeg")


def test_save_sprite_file(tmp_path):
    """With output_sprite, the sprite is written to a file and its name is returned."""
    img, _ = _simulate_img()
    mask, img, _, _ = bp._mask_stat_map(img, threshold=None)
    for palette in (False, True):
        out = tmp_path / f"sprite_{palette}.png"
        assert bp._save_sprite(
            img, vmin=0, vmax=1, mask=mask, output_sprite=str(out), palette=palette
        ) == str(out)
        assert out.read_bytes().startswith(b"\x89PNG")


@pytest.mark.parametrize("palette", [False, True])
def test_viewer_substitute_files(tmp_path, monkeypatch, palette):
    """base64=False writes the sprites and the colormap, and the html points to them."""
    monkeypatch.chdir(tmp_path)
    img, _ = _simulate_img()
    bsprite = bp.viewer_substitute(
        cmap="hot", symmetric_cmap=False, threshold=0.1, base64=False, palette=palette
    )
    bsprite.fit(img, bg_img=False)
    for name in ("spriteImg", "overlayImg_0", "colorMap"):
        assert (tmp_path / f"{name}.png").read_bytes().startswith(b"\x89PNG")
        assert f'src="{name}.png"' in bsprite.html_
    assert "base64" not in bsprite.html_


def test_save_cmap():
    """This test covers _save_cmap."""
    # Save the cmap
    cmap_base64 = bp._save_cm("cold_hot", format="png", n_colors=2)

    # Check the colormap is correct
    assert cmap_base64.startswith("iVBORw0KG")
    assert cmap_base64.endswith("ElFTkSuQmCC")


def test_mask_stat_map():
    # Generate simple simulated data with one "spot"
    img, data = _simulate_img()

    # Try not to threshold anything
    mask_img, img, _, _ = bp._mask_stat_map(img, threshold=None)
    assert np.max(get_data(mask_img)) == 0

    # Now threshold at zero
    mask_img, img, _, _ = bp._mask_stat_map(img, threshold=0)
    assert np.min((data == 0) == get_data(mask_img))


def test_load_bg_img():
    # Generate simple simulated data with non-diagonal affine
    affine = np.eye(4)
    affine[0, 0] = -1
    affine[0, 1] = 0.1
    img, _ = _simulate_img(affine)

    # use empty bg_img
    bg_img, _, _, _ = bp._load_bg_img(img, bg_img=None)

    # Check positive isotropic, near-diagonal affine
    _check_affine(bg_img.affine)

    # Try to load the default background
    bg_img, _, _, _ = bp._load_bg_img(img)

    # Check positive isotropic, near-diagonal affine
    _check_affine(bg_img.affine)


def test_resample_stat_map():
    # Start with simple simulated data
    bg_img, data = _simulate_img()

    # Now double the voxel size and mess with the affine
    affine = 2 * np.eye(4)
    affine[3, 3] = 1
    affine[0, 1] = 0.1
    stat_map_img = Nifti1Image(data, affine)

    # Make a mask for the stat image
    mask_img = new_img_like(stat_map_img, data > 0, stat_map_img.affine)

    # Now run the resampling
    stat_map_img, mask_img = bp._resample_stat_map(
        stat_map_img, bg_img, mask_img, resampling_interpolation="nearest"
    )

    # Check positive isotropic, near-diagonal affine
    _check_affine(stat_map_img.affine)
    _check_affine(mask_img.affine)

    # Check voxel size matches bg_img
    assert stat_map_img.affine[0, 0] == bg_img.affine[0, 0], (
        "stat_map_img was not resampled at the resolution of background"
    )
    assert mask_img.affine[0, 0] == bg_img.affine[0, 0], (
        "mask_img was not resampled at the resolution of background"
    )


def test_get_cut_slices():
    # Generate simple simulated data with one "spot"
    img, data = _simulate_img()

    # Use automatic selection of coordinates
    cut_slices = bp._get_cut_slices(img, cut_coords=None, threshold=None)
    assert (cut_slices == [4, 4, 4]).all()

    # Check that using a single number for cut_coords raises an error
    with pytest.raises(ValueError):
        bp._get_cut_slices(img, cut_coords=4, threshold=None)

    # Check that it is possible to manually specify coordinates
    cut_slices = bp._get_cut_slices(img, cut_coords=[2, 2, 2], threshold=None)
    assert (cut_slices == [2, 2, 2]).all()

    # Check that the affine does not change where the cut is done
    affine = 2 * np.eye(4)
    img = Nifti1Image(data, affine)
    cut_slices = bp._get_cut_slices(img, cut_coords=None, threshold=None)
    assert (cut_slices == [4, 4, 4]).all()


def test_viewer_substitute():
    mni = datasets.load_mni152_template()
    with warnings.catch_warnings(record=True) as w:
        # Create a fake functional image by resample the template
        img = image.resample_img(mni, target_affine=3 * np.eye(3))
        file_template = Path(__file__).resolve().parent / "data" / "html" / "viewer_template.html"
        template = tempita.Template.from_filename(file_template, encoding="utf-8")
        bsprite = bp.viewer_substitute(
            cmap="gray",
            symmetric_cmap=False,
            black_bg=True,
            threshold=None,
            vmax=250,
            title="Slice viewer",
            value=False,
        )
        bsprite.fit(img)
        viewer = bsprite.transform(template, javascript="js", html="html", library="bsprite")
        _check_html(viewer)

        bsprite.fit(img, bg_img=mni)
        viewer = bsprite.transform(template, javascript="js", html="html", library="bsprite")
        _check_html(viewer)

        bsprite.fit(img, bg_img=None)
        viewer = bsprite.transform(template, javascript="js", html="html", library="bsprite")
        _check_html(viewer)

        img_4d = image.new_img_like(img, get_data(img)[:, :, :, np.newaxis])
        ndim = 4
        assert len(img_4d.shape) == ndim
        bsprite.fit(img_4d)

    # Check that all warnings were expected
    warnings_set = {warning_.category for warning_ in w}
    expected_set = {FutureWarning, UserWarning, DeprecationWarning}
    assert warnings_set.issubset(expected_set), (
        f"the following warnings were not expected: {warnings_set.difference(expected_set)}"
    )


def test_viewer_substitute_radiological():
    mni = datasets.load_mni152_template()

    # Create a fake functional image by resample the template
    img = image.resample_img(
        mni, target_affine=3 * np.eye(3), copy_header=True, force_resample=True
    )

    file_template = Path(__file__).resolve().parent / "data" / "html" / "viewer_template.html"

    template = tempita.Template.from_filename(file_template, encoding="utf-8")

    bsprite = bp.viewer_substitute(
        cmap="gray",
        symmetric_cmap=False,
        black_bg=True,
        threshold=None,
        vmax=250,
        title="Slice viewer",
        value=False,
        radiological=False,
        showLR=False,
    )
    bsprite.fit(img)
    viewer = bsprite.transform(template, javascript="js", html="html", library="bsprite")

    _check_html(viewer)


def test_iter_volumes_3d():
    """_iter_volumes yields the input unchanged for a 3D image."""
    img, _ = _simulate_img()
    volumes = list(bp._iter_volumes(img))
    assert len(volumes) == 1
    assert volumes[0] is img


def test_iter_volumes_4d():
    """_iter_volumes splits a 4D image into its constituent 3D volumes."""
    img, data = _simulate_img()
    data_4d = np.stack([data, data * 2, data * 3], axis=-1)
    img_4d = Nifti1Image(data_4d, np.eye(4))
    volumes = list(bp._iter_volumes(img_4d))
    assert len(volumes) == 3
    # Each volume should contain the expected data
    for i, vol in enumerate(volumes):
        np.testing.assert_allclose(vol.get_fdata(), data * (i + 1))


def test_iter_volumes_list():
    """_iter_volumes yields items from a list of 3D images."""
    img, _ = _simulate_img()
    img2, _ = _simulate_img()
    volumes = list(bp._iter_volumes([img, img2]))
    assert len(volumes) == 2
    assert volumes[0] is img
    assert volumes[1] is img2


def test_viewer_substitute_4d():
    """fit() on a 4D image generates one sprite per volume."""
    img, data = _simulate_img()
    data_4d = np.stack([data, data * 0.5, data * 0.25], axis=-1)
    img_4d = Nifti1Image(data_4d, np.eye(4))

    bsprite = bp.viewer_substitute(
        cmap="gray",
        symmetric_cmap=False,
        black_bg=True,
        threshold=None,
        vmax=1,
        title=None,
        value=False,
    )
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        bsprite.fit(img_4d, bg_img=None)

    assert len(bsprite.sprites_overlay_) == 3, (
        f"Expected 3 sprites, got {len(bsprite.sprites_overlay_)}"
    )
    # Each sprite should be a valid base64 PNG
    for sprite in bsprite.sprites_overlay_:
        assert sprite.startswith("iVBORw0KG"), "Sprite is not a valid base64 PNG"


def test_viewer_substitute_list():
    """fit() on a list of 3D images generates one sprite per image."""
    img, data = _simulate_img()
    img2 = Nifti1Image(data * 0.5, np.eye(4))

    bsprite = bp.viewer_substitute(
        cmap="gray",
        symmetric_cmap=False,
        black_bg=True,
        threshold=None,
        vmax=1,
        title=None,
        value=False,
    )
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        bsprite.fit([img, img2], bg_img=None)

    assert len(bsprite.sprites_overlay_) == 2


def test_viewer_size_views():
    shape = (60, 72, 60)
    assert bp._viewer_size(shape) == bp._viewer_size(shape, "all")
    assert bp._viewer_size(shape, "sagittal") == (600, np.ceil(1.2 * 60 / 72 * 600))
    assert bp._viewer_size(shape, "coronal") == (600, np.ceil(1.2 * 60 / 60 * 600))
    assert bp._viewer_size(shape, "axial") == (600, np.ceil(1.2 * 72 / 60 * 600))


def test_viewer_substitute_view():
    mni = datasets.load_mni152_template()
    img = image.resample_img(
        mni, target_affine=3 * np.eye(3), copy_header=True, force_resample=True
    )
    file_template = Path(__file__).resolve().parent / "data" / "html" / "viewer_template.html"
    template = tempita.Template.from_filename(file_template, encoding="utf-8")

    for view in ("all", "sagittal", "coronal", "axial"):
        bsprite = bp.viewer_substitute(cmap="gray", symmetric_cmap=False, threshold=None, view=view)
        bsprite.fit(img)
        viewer = bsprite.transform(template, javascript="js", html="html", library="bsprite")
        assert f'view: "{view}"' in str(viewer)

    with pytest.raises(ValueError, match="Invalid view"):
        bp.viewer_substitute(view="oblique")


def _check_html(html_view):
    """Check the presence of some expected code in the html viewer."""
    assert isinstance(html_view, bp.StatMapView)
    assert "var brain =" in str(html_view)
    assert "overlayImg" in str(html_view)


def test_view_fmri():
    """view_fmri returns a valid StatMapView for a 4D image."""
    img, data = _simulate_img()
    img_4d = Nifti1Image(np.stack([data, data * 0.5], axis=-1), np.eye(4))
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        viewer = bp_viewer.view_fmri(img_4d, bg_img=None, threshold=None, value=False)
    assert isinstance(viewer, bp.StatMapView)
    assert "bsLabels" in str(viewer)
    assert "frameSlider" in str(viewer)
    assert "Volume 0" in str(viewer)


def test_view_fmri_tr():
    """view_fmri auto-generates time labels when tr is provided."""
    img, data = _simulate_img()
    img_4d = Nifti1Image(np.stack([data, data * 0.5, data * 0.25], axis=-1), np.eye(4))
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        viewer = bp_viewer.view_fmri(img_4d, bg_img=None, threshold=None, value=False, tr=2.0)
    assert "Volume 0 (t=0 sec)" in str(viewer)
    assert "Volume 1 (t=2 sec)" in str(viewer)
    assert "Volume 2 (t=4 sec)" in str(viewer)


def test_view_fmri_labels():
    """view_fmri respects custom labels and raises on length mismatch."""
    img, data = _simulate_img()
    img_4d = Nifti1Image(np.stack([data, data * 0.5], axis=-1), np.eye(4))
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        viewer = bp_viewer.view_fmri(
            img_4d, bg_img=None, threshold=None, value=False, labels=["A", "B"]
        )
    assert '"A"' in str(viewer)
    with pytest.raises(ValueError, match="len\\(labels\\)"):
        bp_viewer.view_fmri(img_4d, bg_img=None, threshold=None, value=False, labels=["only one"])


def test_view_registration():
    """view_registration returns a valid StatMapView with an opacity slider."""
    img, _ = _simulate_img()
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        viewer = bp_viewer.view_registration(img, bg_img=None, value=False)
    assert isinstance(viewer, bp.StatMapView)
    assert "opacitySlider" in str(viewer)
    assert "50%" in str(viewer)


def test_view_registration_opacity():
    """view_registration reflects the initial opacity in the HTML output."""
    img, _ = _simulate_img()
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        viewer = bp_viewer.view_registration(img, bg_img=None, value=False, opacity=0.75)
    assert "75%" in str(viewer)


def _coarse_stat_map():
    import nibabel as nib

    data = np.random.default_rng(0).normal(size=(10, 12, 10))
    affine = np.diag([3.0, 3.0, 3.0, 1.0])
    affine[:3, 3] = [-15, -18, -12]
    return nib.Nifti1Image(data, affine)


def test_overlay_grid_same_fov():
    import nibabel as nib

    bg = nib.Nifti1Image(np.zeros((30, 36, 30)), np.diag([1.0, 1.0, 1.0, 1.0]))
    affine, shape = bp._overlay_grid(bg, _coarse_stat_map())
    assert shape == (10, 12, 10)
    corner_bg = bg.affine[:3, 3] - 0.5
    corner_ov = affine[:3, 3] - 0.5 * affine[:3, :3].sum(axis=1)
    np.testing.assert_allclose(corner_bg, corner_ov)
    np.testing.assert_allclose(np.diag(affine)[:3], 3.0)


def test_res_overlay_option():
    stat = _coarse_stat_map()
    with pytest.raises(ValueError, match="res_overlay"):
        bp.viewer_substitute(res_overlay="nope")
    ov = bp.viewer_substitute(res_overlay="overlay", threshold=None)
    ov.fit(stat, bg_img=None)
    bgv = bp.viewer_substitute(res_overlay="background", threshold=None)
    bgv.fit(stat, bg_img=None)
    assert bgv.overlay_shape_ == bgv.bg_shape_
    assert ov.bg_shape_ == bgv.bg_shape_
    assert ov.overlay_shape_ != ov.bg_shape_ or ov.bg_shape_ == (10, 12, 10)


def _decode_label_sprite(sprite):
    """Decode a base64 or file label sprite to an integer array."""
    from base64 import b64decode
    from io import BytesIO

    from PIL import Image

    if Path(str(sprite)).suffix == ".png":
        image = Image.open(sprite)
    else:
        image = Image.open(BytesIO(b64decode(sprite)))
    rgba = np.asarray(image.convert("RGBA")).astype(np.int64)
    assert np.all(rgba[..., 3] == 255)
    return rgba[..., 0] | (rgba[..., 1] << 8) | (rgba[..., 2] << 16)


def _label_img(n_labels, shape=(12, 10, 8), scale=1, affine=None):
    """Volume with labels 1..n_labels * scale in contiguous blocks."""
    rng = np.random.default_rng(0)
    data = np.zeros(shape, dtype=np.int32)
    flat = data.reshape(-1)
    flat[:n_labels] = np.arange(1, n_labels + 1) * scale
    rng.shuffle(flat)
    return Nifti1Image(data, np.eye(4) if affine is None else affine)


@pytest.mark.parametrize("radiological", [False, True])
def test_save_label_sprite_layout(radiological):
    """The sprite has the layout of _data_to_sprite."""
    img = _label_img(300)
    sprite, info = bp.save_label_sprite(img, radiological=radiological)
    decoded = _decode_label_sprite(sprite)
    expected = bp._data_to_sprite(get_data(img).astype(float), radiological)
    np.testing.assert_array_equal(decoded, expected.astype(int))
    assert info["shape"] == (12, 10, 8)
    assert len(info["labels"]) == 300


def test_save_label_sprite_two_bytes_and_relabel():
    """More than 255 labels use the second byte; relabel renumbers."""
    img = _label_img(300, scale=7)
    sprite, info = bp.save_label_sprite(img)
    decoded = _decode_label_sprite(sprite)
    assert decoded.max() == 300
    np.testing.assert_array_equal(np.unique(decoded[decoded > 0]), np.arange(1, 301))
    np.testing.assert_array_equal(info["labels"], np.arange(1, 301) * 7)


def test_save_label_sprite_three_bytes():
    """With relabel=False, labels above 65535 round trip."""
    data = np.zeros((4, 4, 4), dtype=np.int32)
    data[0, 0, 0] = 70000
    data[1, 1, 1] = 5
    data[2, 2, 2] = 2**24 - 1
    sprite, _ = bp.save_label_sprite(Nifti1Image(data, np.eye(4)), relabel=False)
    decoded = _decode_label_sprite(sprite)
    assert set(np.unique(decoded)) == {0, 5, 70000, 2**24 - 1}
    with pytest.raises(ValueError, match="2\\*\\*24"):
        data[3, 3, 3] = 2**24
        bp.save_label_sprite(Nifti1Image(data, np.eye(4)), relabel=False)


def test_save_label_sprite_file(tmp_path):
    """File and base64 outputs hold the same sprite."""
    img = _label_img(10)
    out = tmp_path / "labels.png"
    name, _ = bp.save_label_sprite(img, output_sprite=out)
    b64, _ = bp.save_label_sprite(img)
    assert name == out
    np.testing.assert_array_equal(_decode_label_sprite(out), _decode_label_sprite(b64))


def test_save_label_sprite_resampling():
    """Resampling to the field of view of the background creates no new label."""
    img = _label_img(20, shape=(8, 8, 8), affine=np.diag([2.0, 2.0, 2.0, 1.0]))
    bg = Nifti1Image(np.zeros((16, 16, 16)), np.eye(4))
    sprite, info = bp.save_label_sprite(img, bg_img=bg)
    assert info["shape"] == (8, 8, 8)
    decoded = _decode_label_sprite(sprite)
    assert set(np.unique(decoded)) <= set(range(21))


def test_save_label_sprite_errors():
    """Non-integer and negative data are rejected."""
    with pytest.raises(ValueError, match="non-negative integer"):
        bp.save_label_sprite(Nifti1Image(np.full((3, 3, 3), 0.5), np.eye(4)))
    with pytest.raises(ValueError, match="non-negative integer"):
        bp.save_label_sprite(Nifti1Image(np.full((3, 3, 3), -1.0), np.eye(4)))
