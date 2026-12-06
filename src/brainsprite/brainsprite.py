"""Python interface for the brainsprite.js library."""

import warnings
from base64 import b64decode, b64encode
from io import BytesIO
from pathlib import Path

import numpy as np
import tempita
from matplotlib.image import imsave
from nibabel.affines import apply_affine
from nilearn._utils.extmath import fast_abs_percentile
from nilearn._utils.html_document import HTMLDocument
from nilearn._utils.niimg import safe_get_data
from nilearn._utils.param_validation import check_threshold
from nilearn.datasets import load_mni152_template
from nilearn.image import (
    check_niimg_3d,
    new_img_like,
    reorder_img,
    resample_img,
    resample_to_img,
)
from nilearn.plotting import cm
from nilearn.plotting._engine_utils import colorscale
from nilearn.plotting.find_cuts import find_xyz_cut_coords
from nilearn.plotting.image.utils import load_anat


def _data_to_sprite(data, radiological=False):
    """Convert a 3D array into a sprite of sagittal slices.
    Returns: sprite (2D numpy array)
    If each sagittal slice is nz (height) x ny (width) pixels, the sprite
    size is (M x nz) x (N x ny), where M and N are computed to be roughly
    equal. All slices are pasted together row by row, from top left to
    bottom right. The last row is completed with empty slices.
    """
    nx, ny, nz = data.shape
    nrows = int(np.ceil(np.sqrt(nx)))
    ncolumns = int(np.ceil(nx / float(nrows)))

    sprite = np.zeros((nrows * nz, ncolumns * ny))
    indrow, indcol = np.where(np.ones((nrows, ncolumns)))

    if radiological:
        for xx in range(nx):
            # we need to flip the image in the x axis
            sprite[
                (indrow[xx] * nz) : ((indrow[xx] + 1) * nz),
                (indcol[xx] * ny) : ((indcol[xx] + 1) * ny),
            ] = data[nx - xx - 1, :, ::-1].transpose()
    else:
        for xx in range(nx):
            # we need to flip the image in the x axis
            sprite[
                (indrow[xx] * nz) : ((indrow[xx] + 1) * nz),
                (indcol[xx] * ny) : ((indcol[xx] + 1) * ny),
            ] = data[xx, :, ::-1].transpose()

    return sprite


def _threshold_data(data, threshold=None):
    """Threshold a data array.
    Returns: data (array), mask (boolean array) threshold (updated).
    """
    # If threshold is None, do nothing
    if threshold is None:
        mask = np.full(data.shape, False)
        return data, mask, threshold

    # Deal with automatic settings of plot parameters
    if threshold == "auto":
        # Threshold epsilon below a percentile value, to be sure that some
        # voxels pass the threshold
        threshold = fast_abs_percentile(data) - 1e-5

    # Threshold
    threshold = check_threshold(
        threshold, data, percentile_func=fast_abs_percentile, name="threshold"
    )

    # Mask data
    mask = data == 0 if threshold == 0 else (data >= -threshold) & (data <= threshold)
    data = data * np.logical_not(mask)
    if not np.any(mask):
        warnings.warn(
            f"Threshold given was {threshold}, but the data has no values below {data.min()}. ",
            stacklevel=2,
        )
    return data, mask, threshold


def _bytes_io_to_base64(handle_io):
    """Encode the content of a bytesIO virtual file as base64.
    Also closes the file.
    Returns: data.
    """
    handle_io.seek(0)
    data = b64encode(handle_io.read()).decode("utf-8")
    handle_io.close()
    return data


def _mask_stat_map(stat_map_img, threshold=None):
    """Load a stat map and apply a threshold.
    Returns: mask_img, stat_map_img, data, threshold.
    """
    # Load stat map
    stat_map_img = check_niimg_3d(stat_map_img, dtype="auto")
    data = safe_get_data(stat_map_img, ensure_finite=True)

    # threshold the stat_map
    if threshold is not None:
        data, mask, threshold = _threshold_data(data, threshold)
        mask_img = new_img_like(stat_map_img, mask, stat_map_img.affine)
    else:
        mask_img = new_img_like(stat_map_img, np.zeros(data.shape), stat_map_img.affine)
    return mask_img, stat_map_img, data, threshold


def _load_bg_img(stat_map_img, bg_img="MNI152", black_bg="auto", dim="auto"):
    """Load and resample bg_img in an isotropic resolution,
    with a positive diagonal affine matrix.
    Returns: bg_img, bg_min, bg_max, black_bg.
    """
    if (bg_img is None or bg_img is False) and black_bg == "auto":
        black_bg = False

    if bg_img is not None and bg_img is not False:
        if isinstance(bg_img, str) and bg_img == "MNI152":
            bg_img = load_mni152_template()
        bg_img, black_bg, bg_min, bg_max = load_anat(bg_img, dim=dim, black_bg=black_bg)
    else:
        bg_img = new_img_like(stat_map_img, np.zeros(stat_map_img.shape), stat_map_img.affine)
        bg_min = 0
        bg_max = 0
    bg_img = reorder_img(bg_img, resample="nearest", copy_header=True)
    return bg_img, bg_min, bg_max, black_bg


def _resample_stat_map(
    stat_map_img,
    bg_img,
    mask_img,
    resampling_interpolation="continuous",
    res_overlay="background",
):
    """Resample the stat map and mask to the background grid
    (``res_overlay="background"``) or to a grid with the field of view of the
    background and a voxel size close to the stat map (``res_overlay="overlay"``).
    Returns: stat_map_img, mask_img.
    """
    if res_overlay == "overlay":
        affine, shape = _overlay_grid(bg_img, stat_map_img)
        stat_map_img = resample_img(
            stat_map_img,
            target_affine=affine,
            target_shape=shape,
            interpolation=resampling_interpolation,
            force_resample=True,
            copy_header=True,
        )
        mask_img = resample_img(
            mask_img,
            target_affine=affine,
            target_shape=shape,
            fill_value=1,
            interpolation="nearest",
            force_resample=True,
            copy_header=True,
        )
        return stat_map_img, mask_img

    stat_map_img = resample_to_img(
        stat_map_img,
        bg_img,
        interpolation=resampling_interpolation,
        force_resample=True,
        copy_header=True,
    )
    mask_img = resample_to_img(
        mask_img,
        bg_img,
        fill_value=1,
        interpolation="nearest",
        force_resample=True,
        copy_header=True,
    )

    return stat_map_img, mask_img


def _overlay_grid(bg_img, stat_map_img):
    """Build a grid with the field of view of bg_img and a voxel size close
    to the one of stat_map_img.

    The grid is edge-aligned with bg_img (the outer corner of voxel 0 is the
    same), and per axis ``n_ov * vox_ov == n_bg * vox_bg``.
    Returns: affine, shape.
    """
    bg_affine = bg_img.affine
    bg_shape = np.array(bg_img.shape[:3])
    vox_bg = np.sqrt((bg_affine[:3, :3] ** 2).sum(axis=0))
    vox_stat = np.sqrt((stat_map_img.affine[:3, :3] ** 2).sum(axis=0))
    shape = np.maximum(1, np.round(bg_shape * vox_bg / vox_stat)).astype(int)
    scale = bg_shape / shape
    affine = bg_affine.copy()
    affine[:3, :3] = bg_affine[:3, :3] * scale
    # keep the outer corner of voxel 0 identical
    corner = bg_affine[:3, 3] - 0.5 * bg_affine[:3, :3].sum(axis=1)
    affine[:3, 3] = corner + 0.5 * affine[:3, :3].sum(axis=1)
    return affine, tuple(int(n) for n in shape)


_VIEWS = ("all", "sagittal", "coronal", "axial")


def _viewer_size(shape, view="all"):
    """Define the size of the viewer.
    Returns: width_view, height_view.
    """
    if view != "all":
        # A single panel: use its own aspect ratio, with 20% extra height
        # for annotation and margin.
        panel_width, panel_height = {
            "sagittal": (shape[1], shape[2]),
            "coronal": (shape[0], shape[2]),
            "axial": (shape[0], shape[1]),
        }[view]
        width_view = 600
        return width_view, np.ceil(1.20 * panel_height / panel_width * width_view)

    # slices_width = sagittal_width (y) + coronal_width (x) + axial_width (x)
    slices_width = shape[1] + 2 * shape[0]

    # slices_height = max of sagittal_height (z), coronal_height (z), and
    # axial_height (y).
    # Also add 20% extra height for annotation and margin
    slices_height = np.max([shape[1], shape[2]])
    slices_height = 1.20 * slices_height

    # Get the final size of the viewer
    width_view = 600
    ratio = slices_height / slices_width
    height_view = np.ceil(ratio * width_view)

    return width_view, height_view


def _get_cut_slices(stat_map_img, cut_coords=None, threshold=None):
    """For internal use. Find slice numbers for the cut."""
    # Select coordinates for the cut
    if cut_coords is None:
        cut_coords = find_xyz_cut_coords(stat_map_img, activation_threshold=threshold)

    # Convert cut coordinates into cut slices
    try:
        cut_slices = apply_affine(np.linalg.inv(stat_map_img.affine), cut_coords)
    except ValueError as e:
        raise ValueError(
            "The input given for display_mode='ortho' needs to be "
            "a list of 3d world coordinates in (x, y, z). "
            f"You provided cut_coords={cut_coords}"
        ) from e
    except IndexError as e:
        raise ValueError(
            "The input given for display_mode='ortho' needs to be "
            "a list of 3d world coordinates in (x, y, z). "
            f"You provided single cut, cut_coords={cut_coords}"
        ) from e

    return cut_slices


def _png_bytes(sprite, vmin, vmax, cmap, palette=False):
    """Encode a 2D sprite (possibly a masked array) as PNG bytes.

    By default the sprite is mapped through the colormap and stored as RGBA.
    With ``palette=True`` it is stored as an 8-bit palette PNG instead: each pixel
    is an index into the 256 colors of ``cmap``, which is typically several times
    smaller. Masked pixels are transparent. Because one palette index is reserved
    for transparency, the highest color level of a masked sprite is merged into
    the one below it; every other pixel has exactly the color it has in RGBA.
    """
    if not palette:
        handle = BytesIO()
        imsave(handle, sprite, vmin=vmin, vmax=vmax, cmap=cmap, format="png")
        return handle.getvalue()

    from matplotlib import colormaps
    from PIL import Image

    cmap = colormaps[cmap] if isinstance(cmap, str) else cmap
    masked = np.ma.getmaskarray(sprite)
    scaled = np.clip((np.ma.getdata(sprite) - vmin) / ((vmax - vmin) or 1), 0, 1)
    scaled = np.nan_to_num(scaled)
    top = 254 if masked.any() else 255
    index = np.minimum(np.floor(scaled * 256), top).astype(np.uint8)
    if masked.any():
        index[masked] = 255
    height, width = index.shape
    image = Image.frombytes("P", (width, height), index.tobytes())
    image.putpalette((cmap(np.linspace(0, 1, 256))[:, :3] * 255).round().astype(np.uint8).tobytes())
    alpha = np.full(256, 255, dtype=np.uint8)
    if masked.any():
        alpha[255] = 0
    handle = BytesIO()
    image.save(handle, format="png", optimize=True, transparency=alpha.tobytes())
    return handle.getvalue()


def _save_sprite(
    img,
    vmax,
    vmin,
    output_sprite=None,
    mask=None,
    cmap="Grays",
    format="png",
    radiological=False,
    palette=False,
):
    """Generate a sprite from a 3D Niimg-like object.

    Returns: the sprite as a base64 string when ``output_sprite`` is None,
    otherwise the sprite is written to the file ``output_sprite`` and its name is returned.
    ``palette=True`` stores the sprite as a (smaller) 8-bit palette PNG, see ``_png_bytes``.
    """
    # Create sprite
    sprite = _data_to_sprite(safe_get_data(img, ensure_finite=True), radiological)

    # Mask the sprite
    if mask is not None:
        mask = _data_to_sprite(safe_get_data(mask, ensure_finite=True), radiological)
        sprite = np.ma.array(sprite, mask=mask)

    # Save the sprite
    if palette and format != "png":
        raise ValueError("palette=True is only supported for the png format.")
    if palette:
        data = _png_bytes(sprite, vmin, vmax, cmap, palette=True)
        if output_sprite is None:
            return b64encode(data).decode("utf-8")
        Path(output_sprite).write_bytes(data)
    elif output_sprite is None:
        output_sprite = BytesIO()
        imsave(output_sprite, sprite, vmin=vmin, vmax=vmax, cmap=cmap, format=format)
        output_sprite = _bytes_io_to_base64(output_sprite)
    else:
        imsave(output_sprite, sprite, vmin=vmin, vmax=vmax, cmap=cmap, format=format)

    return output_sprite


def _save_cm(cmap, output_cmap=None, format="png", n_colors=256):
    """Save the colormap of an image as an image file."""
    # the colormap
    data = np.arange(0.0, n_colors) / (n_colors - 1.0)
    data = data.reshape([1, n_colors])

    if output_cmap is None:
        output_cmap = BytesIO()
        imsave(output_cmap, data, cmap=cmap, format=format)
        output_cmap = _bytes_io_to_base64(output_cmap)
    else:
        imsave(output_cmap, data, cmap=cmap, format=format)
    return output_cmap


def _iter_volumes(stat_map_img):
    """Yield 3D NIfTI volumes from a 4D image or list of 3D images."""
    import nibabel as nib

    if isinstance(stat_map_img, list):
        yield from stat_map_img
    else:
        shape = getattr(stat_map_img, "shape", None)
        if shape is not None and len(shape) == 4 and shape[3] > 1:
            data = stat_map_img.get_fdata()
            affine = stat_map_img.affine
            for i in range(shape[3]):
                yield nib.Nifti1Image(data[..., i], affine)
        else:
            yield stat_map_img  # 3D or 4D with single time point (handled by check_niimg_3d)


def save_label_sprite(
    label_img,
    output_sprite=None,
    bg_img=None,
    radiological=False,
    relabel=True,
):
    """Save a 3D volume of integer labels as a brainsprite sprite.

    The sprite has the layout of a brainsprite sprite. Pixel value 0 is the
    background. A label ``v`` is stored as ``R = v & 255``, ``G = (v >> 8) & 255``,
    ``B = v >> 16`` and ``A = 255``, in a PNG without color chunks, so that it
    can be decoded exactly by ``brainspriteParcels`` in the browser.

    Parameters
    ----------
    label_img : Niimg-like
        3D image of non-negative integer values (0 is background).
    output_sprite : str or Path, optional
        File name of the png sprite. If None, the sprite is returned as base64 text.
    bg_img : Niimg-like, optional
        Background image of the viewer. If given, the labels are resampled
        (nearest neighbour) to a grid with the field of view of the background and
        the voxel size of the labels, as for ``viewer_substitute(res_overlay="overlay")``.
    radiological : bool, default False
        Flip the sprite left-right, to match a radiological viewer.
    relabel : bool, default True
        If True, the sorted non-zero labels are renumbered ``1..N``. If False,
        values are kept, and must be smaller than 2**24.

    Returns
    -------
    sprite : str
        The base64 text of the png, or the file name if ``output_sprite`` is given.
    info : dict
        ``labels``: the sorted source labels (``labels[i]`` is the source
        label of stored value ``i + 1`` if ``relabel`` is True), ``shape`` and
        ``affine`` of the sprite grid.
    """
    from PIL import Image

    label_img = check_niimg_3d(label_img)
    if bg_img is not None:
        bg_img = check_niimg_3d(bg_img)
    data = np.asarray(safe_get_data(label_img, ensure_finite=True))
    if data.min() < 0 or not np.all(data == np.round(data)):
        raise ValueError("label_img must contain non-negative integer values.")

    if bg_img is not None:
        affine, shape = _overlay_grid(bg_img, label_img)
        label_img = resample_img(
            label_img,
            target_affine=affine,
            target_shape=shape,
            interpolation="nearest",
            force_resample=True,
            copy_header=True,
        )
        data = np.asarray(safe_get_data(label_img, ensure_finite=True))
    data = np.round(data).astype(np.int64)

    labels = np.unique(data[data > 0])
    if relabel:
        stored = np.zeros(data.shape, dtype=np.int64)
        stored[data > 0] = np.searchsorted(labels, data[data > 0]) + 1
    else:
        if labels.size and labels.max() >= 2**24:
            raise ValueError("Labels must be smaller than 2**24 when relabel is False.")
        stored = data
    if stored.max(initial=0) >= 2**24:
        raise ValueError("Too many labels: at most 2**24 - 1 are supported.")

    sprite = _data_to_sprite(stored.astype(np.float64), radiological).astype(np.int64)
    rgba = np.zeros(sprite.shape + (4,), dtype=np.uint8)
    rgba[..., 0] = sprite & 255
    rgba[..., 1] = (sprite >> 8) & 255
    rgba[..., 2] = sprite >> 16
    rgba[..., 3] = 255

    image = Image.fromarray(rgba, mode="RGBA")
    if output_sprite is None:
        handle = BytesIO()
        image.save(handle, format="PNG")
        output = _bytes_io_to_base64(handle)
    else:
        image.save(output_sprite, format="PNG")
        output = output_sprite
    info = {
        "labels": labels,
        "shape": tuple(int(n) for n in label_img.shape[:3]),
        "affine": label_img.affine,
    }
    return output, info


class StatMapView(HTMLDocument):
    pass


class viewer_substitute:
    """Templating tool to insert a brainsprite viewer in an HTML document.

    :param canvas: The label for the brainsprite html canvas.
    :type canvas: str, optional
    :param sprite: The label for the html sprite background image.
    :type sprite: str, optional
    :param sprite_overlay: The label for the html sprite overlay image.
    :type sprite_overlay: str, optional
    :param img_colorMap: The label for the html colormap image.
    :type img_colorMap: str, optional
    :param cut_coords: The MNI coordinates of the point where the cut is performed
        as a 3-tuple: (x, y, z). If None is given, the cuts are calculated
        automatically.
    :type cut_coords: None, or a tuple of floats, optional
    :param colorbar: If True, display a colorbar on top of the plots.
    :type colorbar: boolean, optional
    :param title: The title displayed on the figure (or None: no title).
    :type title: string or None, optional
    :param threshold: If None is given, the image is not thresholded.
        If a string of the form "90%" is given, use the 90-th percentile of
        the absolute value in the image.
        If a number is given, it is used to threshold the image:
        values below the threshold (in absolute value) are plotted
        as transparent. If auto is given, the threshold is determined
        automatically.
    :type threshold: string, number or None, optional
    :param annotate: If annotate is True, current cuts are added to the viewer.
    :type annotate: boolean, optional
    :param draw_cross: If draw_cross is True, a cross is drawn on the plot to
        indicate the cuts.
    :type draw_cross: boolean, optional
    :param black_bg: If True, the background of the image is set to be black.
        Otherwise, a white background is used.
        If set to auto, an educated guess is made to find if the background
        is white or black.
    :type black_bg: boolean, optional
    :param cmap: The colormap for specified image.
    :type cmap:  matplotlib colormap, optional
    :param symmetric_cmap: True: make colormap symmetric (ranging from -vmax to vmax).
        False: the colormap will go from the minimum of the volume to vmax.
        Set it to False if you are plotting a positive volume, e.g. an atlas
        or an anatomical image.
    :type symmetric_cmap: bool, optional
    :param dim: Dimming factor applied to background image. By default, automatic
        heuristics are applied based upon the background image intensity.
        Accepted float values, where a typical scan is between -2 and 2
        (-2 = increase contrast; 2 = decrease contrast), but larger values
        can be used for a more pronounced effect. 0 means no dimming.
    :type dim: float or 'auto', optional
    :param vmax: max value for mapping colors.
        If vmax is None and symmetric_cmap is True, vmax is the max
        absolute value of the volume.
        If vmax is None and symmetric_cmap is False, vmax is the max
        value of the volume.
    :type vmax: float, or None, optional
    :param vmin: min value for mapping colors.
        If `symmetric_cmap` is `True`, `vmin` is always equal to `-vmax` and
        cannot be chosen.
        If `symmetric_cmap` is `False`, `vmin` defaults to the min of the
        image, or 0 when a threshold is used.
    :type vmin: float, or None, optional
    :param resampling_interpolation: The interpolation method for resampling.
        Can be 'continuous', 'linear', or 'nearest'.
        See nilearn.image.resample_img
    :type resampling_interpolation: string, optional
    :param res_overlay: Resolution of the overlay sprites. "overlay" (default)
        keeps the overlay close to its native voxel size, on a grid with the
        same field of view as the background (smaller sprites; the browser
        interpolates at display time). "background" resamples the overlay to
        the grid of the background.
    :type res_overlay: {"overlay", "background"}, optional
    :param opacity: The level of opacity of the overlay (0: transparent, 1: opaque)
    :type opacity: float in [0,1], optional
    :param value: display the value of the overlay at the current voxel.
    :type value: boolean, optional
    :param base64: turn on/off embedding of sprites in the html using base64 encoding.
        If the flag is off, the sprites (and the colorbar) will be saved in
        files named based on parameters sprite, sprite_overlay and img_colorMap.
    :type base64: boolean (default True)
    :param palette: store the sprites as 8-bit palette PNGs (indices into the
        256 colors of the colormap) instead of RGBA: much smaller files. One
        index is used for transparency, so in a masked overlay the highest color
        level is merged into the one below it.
    :type palette: boolean (default False)
    :type radiological: boolean (default False)
    :type showLR: boolean (default True)
    :param view: the panels to display: "all" (sagittal, coronal and axial side
        by side), or a single panel: "sagittal", "coronal" or "axial". In a
        single view, the through-plane slice is set with `cut_coords`.
    :type view: string (default "all")

    :return bsprite: a brainsprite viewer template substitution tool.

    """

    def __init__(  # noqa: PLR0915
        self,
        canvas="3Dviewer",
        sprite="spriteImg",
        sprite_overlay="overlayImg",
        img_colorMap="colorMap",
        cut_coords=None,
        colorbar=True,
        title=None,
        threshold=1e-6,
        annotate=True,
        draw_cross=True,
        black_bg="auto",
        cmap=cm.cold_hot,
        symmetric_cmap=True,
        dim="auto",
        vmax=None,
        vmin=None,
        resampling_interpolation="continuous",
        res_overlay="overlay",
        opacity=1,
        value=True,
        base64=True,
        radiological=False,
        showLR=True,
        palette=False,
        view="all",
    ):
        """Set up default attributes for the class."""
        if view not in _VIEWS:
            raise ValueError(f"Invalid view {view!r}. Valid values are: {', '.join(_VIEWS)}.")
        self.view = view
        if res_overlay not in ("overlay", "background"):
            raise ValueError(f"res_overlay must be 'overlay' or 'background', got {res_overlay!r}.")
        self.res_overlay = res_overlay
        self.canvas = canvas
        self.sprite = sprite
        self.sprite_overlay = sprite_overlay
        self.img_colorMap = img_colorMap
        self.cut_coords = cut_coords
        self.colorbar = colorbar
        self.title = title
        self.threshold = threshold
        self.annotate = annotate
        self.draw_cross = draw_cross
        self.black_bg = black_bg
        self.cmap = cmap
        self.symmetric_cmap = symmetric_cmap
        self.dim = dim
        self.vmax = vmax
        self.vmin = vmin
        self.resampling_interpolation = resampling_interpolation
        self.opacity = opacity
        self.value = value
        self.base64 = base64
        self.palette = palette
        self.radiological = radiological
        self.showLR = showLR

    def fit(self, stat_map_img, bg_img="MNI152"):
        """Generate sprite and meta-data from a brain volume. Also optionally
        incorporate a background image.

        :param stat_map_img: The statistical map image. Can be a 3D volume,
            a 4D volume (each time point becomes a separate overlay), or a list
            of 3D Niimg-like objects.
        :type stat_map_img: Niimg-like object or list of Niimg-like objects.
            See https://nilearn.github.io/dev/manipulating_images/index.html
        :param bg_img: The background image that the stat map will be plotted on top of.
            If nothing is specified, the MNI152 template will be used.
            To turn off background image, just pass "bg_img=False".
        :type bg_img: Niimg-like object, optional
            See https://nilearn.github.io/dev/manipulating_images/index.html
        """
        # Normalize to list of 3D volumes
        volumes = list(_iter_volumes(stat_map_img))
        first_vol = volumes[0]

        # Process first volume: get threshold and structural info
        mask_img_0, first_vol_processed, data_0, self.threshold = _mask_stat_map(
            first_vol, self.threshold
        )

        # Collect data across all volumes for a global colorscale
        if len(volumes) == 1:
            all_data = data_0.ravel()
        else:
            all_data_parts = [data_0.ravel()]
            for vol in volumes[1:]:
                _, _, vol_data, _ = _mask_stat_map(vol, self.threshold)
                all_data_parts.append(vol_data.ravel())
            all_data = np.concatenate(all_data_parts)

        self.colors_ = colorscale(
            self.cmap,
            all_data,
            threshold=self.threshold,
            symmetric_cmap=self.symmetric_cmap,
            vmax=self.vmax,
            vmin=self.vmin,
        )

        if self.black_bg:
            cfont = "#FFFFFF"
            cbg = "#000000"
        else:
            cfont = "#000000"
            cbg = "#FFFFFF"

        # Load background using first volume
        bg_img, self.bg_min_, self.bg_max_, self.black_bg_ = _load_bg_img(
            first_vol_processed, bg_img, self.black_bg, self.dim
        )

        # Resample first volume for cut slice selection
        first_resampled, _ = _resample_stat_map(
            first_vol_processed, bg_img, mask_img_0, self.resampling_interpolation
        )
        self.cut_slices_ = _get_cut_slices(first_resampled, self.cut_coords, self.threshold)
        self.bg_shape_ = first_resampled.shape
        self.overlay_affine_ = first_resampled.affine
        self.overlay_shape_ = self.bg_shape_
        if self.res_overlay == "overlay":
            ov_first, _ = _resample_stat_map(
                first_vol_processed,
                bg_img,
                mask_img_0,
                self.resampling_interpolation,
                self.res_overlay,
            )
            self.overlay_shape_ = ov_first.shape

        # Generate sprites for all volumes
        self.sprites_overlay_ = []
        for vol in volumes:
            mi, vi, _, _ = _mask_stat_map(vol, self.threshold)
            vi_resampled, mi_resampled = _resample_stat_map(
                vi, bg_img, mi, self.resampling_interpolation, self.res_overlay
            )
            sprite_b64 = _save_sprite(
                img=vi_resampled,
                vmax=self.colors_["vmax"],
                vmin=self.colors_["vmin"],
                mask=mi_resampled,
                cmap=self.cmap,
                radiological=self.radiological,
                palette=self.palette,
            )
            self.sprites_overlay_.append(sprite_b64)

        # Now create the viewer, and populate the sprite data
        self.html_ = self._brainsprite_html(bg_img)

        # Add the javascript snippet
        self.javascript_ = self._brainsprite_js(
            shape=self.bg_shape_,
            overlay_shape=self.overlay_shape_,
            affine=self.overlay_affine_,
            colorFont=cfont,
            colorBackground=cbg,
        )

        # Add the brainsprite.min.js library
        # if the unminified version is present,
        # we rely on it (useful for testing coverage in javascript)
        js_dir = Path(__file__).parent / "data" / "js"
        if (js_dir / "brainsprite.js").exists():
            with (js_dir / "brainsprite.js").open("r") as f:
                self.library_ = f.read()
        else:
            with (js_dir / "brainsprite.min.js").open("r") as f:
                self.library_ = f.read()

        # Suggest a size for the viewer
        # width x height, in pixels
        self.width_, self.height_ = _viewer_size(self.bg_shape_, self.view)

    def transform(
        self,
        template,
        javascript,
        html,
        library,
        namespace=None,
        width=None,
        height=None,
    ):
        """Apply substitution in a template, using tempita.

        :param template: a template where brainsprite data needs to be substituted.
        :type template: tempita template
        :param javascript: the tempita name to substitute with brainsprite javascript snippet.
            If None, javascript is not substituted.
        :type javascript: str or None
        :param html: the tempita name to substitute with brainsprite html snippet.
            If None, html is not substituted.
        :type html: str or None
        :param library: the tempita name to substitute with the brainsprite js library.
            If None, library is not substituted.
        :type library: str or None
        :param namespace: a list of names to substitute, using tempita's substitute method.
        :type namespace: dict
        :param width: the width of the html report.
            If None, the width of the report will be the width of the viewer.
        :type height: int or None
        :param height: the height of the html report.
            If None, the height of the report will be the height of the viewer.
        :type height: int or None
        """
        if namespace is None:
            namespace = {}

        if javascript is not None:
            namespace[javascript] = self.javascript_

        if html is not None:
            namespace[html] = self.html_

        if library is not None:
            namespace[library] = self.library_

        if width is None:
            width = self.width_

        if height is None:
            height = self.height_

        # Populate template
        viewer = template.substitute(namespace)

        return StatMapView(viewer, width=width, height=height)

    def _brainsprite_html(self, bg_img):
        """Create an html snippet for the brainsprite viewer (with sprite data)."""
        # Initiate template
        resource_path = Path(__file__).resolve().parent / "data" / "html"
        if self.base64:
            file_template = resource_path / "brainsprite_template_base64.html"
            tpl = tempita.Template.from_filename(str(file_template), encoding="utf-8")
            snippet_html = tpl.substitute(
                canvas=self.canvas,
                sprite=self.sprite,
                img_colorMap=self.img_colorMap,
                sprite_overlay=self.sprite_overlay,
                bg_base64=_save_sprite(
                    img=bg_img,
                    vmax=self.bg_max_,
                    vmin=self.bg_min_,
                    cmap="gray",
                    radiological=self.radiological,
                    palette=self.palette,
                ),
                overlays_base64=self.sprites_overlay_,
                colormap_base64=_save_cm(cmap=self.colors_["cmap"], format="png"),
            )
        else:
            file_template = resource_path / "brainsprite_template.html"
            tpl = tempita.Template.from_filename(str(file_template), encoding="utf-8")
            file_bg = f"{self.sprite}.png"
            file_colormap = f"{self.img_colorMap}.png"
            _save_sprite(
                output_sprite=file_bg,
                img=bg_img,
                vmax=self.bg_max_,
                vmin=self.bg_min_,
                cmap="gray",
                radiological=self.radiological,
                palette=self.palette,
            )
            _save_cm(output_cmap=file_colormap, cmap=self.colors_["cmap"], format="png")
            overlays_src = []
            for i, sprite_b64 in enumerate(self.sprites_overlay_):
                file_overlay = f"{self.sprite_overlay}_{i}.png"
                Path(file_overlay).write_bytes(b64decode(sprite_b64))
                overlays_src.append(file_overlay)
            snippet_html = tpl.substitute(
                canvas=self.canvas,
                sprite=self.sprite,
                img_colorMap=self.img_colorMap,
                sprite_overlay=self.sprite_overlay,
                bg_src=file_bg,
                colormap_src=file_colormap,
                overlays_src=overlays_src,
            )
        return snippet_html

    def _brainsprite_js(self, shape, affine, colorFont, colorBackground, overlay_shape=None):
        """Create a js snippet for the brainsprite viewer."""
        # Initiate template
        resource_path = Path(__file__).resolve().parent / "data" / "js"
        file_template = resource_path / "brainsprite_template.js"
        tpl = tempita.Template.from_filename(str(file_template), encoding="utf-8")

        # Build one entry per overlay volume (all share the same shape)
        ov = shape if overlay_shape is None else overlay_shape
        overlays_js = [
            {"X": ov[0], "Y": ov[1], "Z": ov[2], "opacity": self.opacity}
            for _ in self.sprites_overlay_
        ]

        return tpl.substitute(
            canvas=self.canvas,
            sprite=self.sprite,
            X=shape[0],
            Y=shape[1],
            Z=shape[2],
            sprite_overlay=self.sprite_overlay,
            overlays_js=overlays_js,
            colorBackground=colorBackground,
            colorFont=colorFont,
            crosshair=float(self.draw_cross),
            affine=affine.tolist(),
            flagCoordinates=float(self.annotate),
            title=self.title,
            flagValue=float(self.value),
            X_num=self.cut_slices_[0] - 1,
            Y_num=self.cut_slices_[1] - 1,
            Z_num=self.cut_slices_[2] - 1,
            img_colorMap=self.img_colorMap,
            min=self.colors_["vmin"],
            max=self.colors_["vmax"],
            colorbar=float(not self.colorbar),
            radiological=float(self.radiological),
            showLR=float(self.showLR),
            view=self.view,
        )
