function displayFloat (v, nbDecimals) {
  const str = parseFloat(v).toFixed(nbDecimals)
  return str.indexOf('.') === -1 ? str + '.' : str.replace(/0+$/, '')
}

function resolveElement (ref) {
  // An element id (string) is looked up in the document, anything else
  // (image, canvas) is returned as is - for internal use
  return typeof ref === 'string' ? document.getElementById(ref) : ref
}

const VIEW_PANELS = { all: ['X', 'Y', 'Z'], sagittal: ['X'], coronal: ['Y'], axial: ['Z'] }

function checkView (view) {
  if (!Object.prototype.hasOwnProperty.call(VIEW_PANELS, view)) {
    throw new Error("Invalid view '" + view + "'. Valid values are: " +
      Object.keys(VIEW_PANELS).map(function (v) { return "'" + v + "'" }).join(', '))
  }
}

function initBrain (params) {
  // Parameter initialization - for internal use

  const defaultParams = {
    smooth: false,
    smoothOverlay: true,
    flagValue: false,
    colorBackground: '#000000',
    flagCoordinates: false,
    origin: { X: 0, Y: 0, Z: 0 },
    voxelSize: 1,
    affine: false,
    heightColorBar: 0.04,
    sizeFont: 0.075,
    colorFont: '#FFFFFF',
    nbDecimals: 3,
    crosshair: false,
    colorCrosshair: '#0000FF',
    sizeCrosshair: 0.9,
    title: false,
    numSlice: false,
    onclick: '',
    radiological: false,
    showLR: true,
    currentOverlay: 0,
    overlayKeys: { prev: 'ArrowLeft', next: 'ArrowRight' },
    view: 'all'
  }
  const brain = Object.assign({}, defaultParams, params)

  // Which panels are visible
  checkView(brain.view)
  brain.panels = VIEW_PANELS[brain.view]

  // Build affine, if not specified
  if (typeof brain.affine === 'boolean' && brain.affine === false) {
    brain.affine = [[brain.voxelSize, 0, 0, -brain.origin.X],
      [0, brain.voxelSize, 0, -brain.origin.Y],
      [0, 0, brain.voxelSize, -brain.origin.Z],
      [0, 0, 0, 1]]
  }
  // Font parameters
  if (brain.flagCoordinates) {
    brain.spaceFont = 0.1
  } else {
    brain.spaceFont = 0
  };

  // Coordinates for current slices -
  // these will get updated when drawing the slices
  brain.coordinatesSlice = { X: 0, Y: 0, Z: 0 }

  // width and height for the canvas
  brain.widthCanvas = { X: 0, Y: 0, Z: 0, max: 0 }
  brain.heightCanvas = { X: 0, Y: 0, Z: 0, max: 0 }
  // horizontal offset of each panel in the canvas
  brain.offsetCanvas = { X: 0, Y: 0, Z: 0 }

  return brain
}

function initCanvas (brain, canvas) {
  // Initialize a series of canvas to store individual slices and the viewer
  // - for internal use

  // The main canvas, where the three slices are drawn
  brain.canvas = resolveElement(canvas)
  brain.context = brain.canvas.getContext('2d')
  brain.context.imageSmoothingEnabled = brain.smooth

  // An in-memory canvas to draw intermediate reconstruction
  // of the coronal slice, at native resolution
  brain.canvasY = document.createElement('canvas')
  brain.contextY = brain.canvasY.getContext('2d')

  // An in-memory canvas to draw intermediate reconstruction
  // of the axial slice, at native resolution
  brain.canvasZ = document.createElement('canvas')
  brain.contextZ = brain.canvasZ.getContext('2d')

  // An in-memory canvas to read the value of pixels
  brain.canvasRead = document.createElement('canvas')
  brain.contextRead = brain.canvasRead.getContext('2d')
  brain.canvasRead.width = 1
  brain.canvasRead.height = 1

  // A master sagittal canvas for the merge of background and overlay
  brain.planes = {}
  brain.planes.canvasMaster = document.createElement('canvas')
  brain.planes.contextMaster = brain.planes.canvasMaster.getContext('2d')

  return brain
}

function initSprite (brain, sprite, nbSlice) {
  // Initialize the sprite and associated dimensions - for internal use

  brain.sprite = resolveElement(sprite)
  brain.nbCol = brain.sprite.width / nbSlice.Y
  brain.nbRow = brain.sprite.height / nbSlice.Z
  brain.nbSlice = {
    X: typeof nbSlice.X !== 'undefined' ? nbSlice.X : brain.nbCol * brain.nbRow,
    Y: nbSlice.Y,
    Z: nbSlice.Z
  }
  if (brain.numSlice === false) {
    brain.numSlice = {
      X: Math.floor(brain.nbSlice.X / 2),
      Y: Math.floor(brain.nbSlice.Y / 2),
      Z: Math.floor(brain.nbSlice.Z / 2)
    }
  };
  return brain
}

function initOverlay (overlayParams, nbSlice) {
  // Initialize a single overlay object - for internal use
  const overlay = Object.assign({}, overlayParams)
  overlay.opacity = typeof overlay.opacity !== 'undefined' ? overlay.opacity : 1
  overlay.sprite = resolveElement(overlay.sprite)
  overlay.nbCol = overlay.sprite.width / nbSlice.Y
  overlay.nbRow = overlay.sprite.height / nbSlice.Z
  overlay.nbSlice = {
    X: typeof nbSlice.X !== 'undefined'
      ? nbSlice.X
      : overlay.nbCol * overlay.nbRow,
    Y: nbSlice.Y,
    Z: nbSlice.Z
  }
  return overlay
}

function initColorMap (colorMap) {
  // Initialize the color map - for internal use.
  colorMap.hide =
    typeof colorMap.hide !== 'undefined' ? colorMap.hide : false
  colorMap.img = resolveElement(colorMap.img)
  colorMap.canvas = document.createElement('canvas')
  colorMap.context = colorMap.canvas.getContext('2d')
  colorMap.canvas.width = colorMap.img.width
  colorMap.canvas.height = colorMap.img.height
  colorMap.context.drawImage(colorMap.img,
    0, 0, colorMap.img.width, colorMap.img.height,
    0, 0, colorMap.img.width, colorMap.img.height)
  return colorMap
}

/**
 * Brainsprite viewer object prototype
 * @param {boolean} params.smooth turn on/off smoothing of the main slices.
 * @param {boolean} params.smoothOverlay turn on/off bilinear interpolation of overlays whose grid is coarser than the background (default true).
 * @param {boolean} params.flagValue turn on/off display of the current value.
 * @param {string} params.colorBackground the color for background.
 * @param {string} params.colorFont the color for the fonts.
 * @param {string} params.colorCrosshair the color of the crosshair.
 * @param {boolean} params.flagCoordinates turn on/off slice coordinates.
 * @param {object} params.origin {"X","Y","Z"} coordinates of the origin .
 * @param {number} params.voxelSize the size of one voxel (assumed to be isotropic)
 * @param {array} params.affine the voxel-to-world transform. Use false for isotropic diagonal using origin and voxelSize.
 * @param {number} params.heightColorBar height of the text for the colorbar.
 * @param {number} params.sizeFont the size of other texts.
 * @param {integer} params.nbDecimals the number of decimals when showing the value.
 * @param {boolean} params.crosshair turns on/off the crosshair.
 * @param {float} params.sizeCrosshair the size of the crosshair, expressed as a fraction of the slice (comprised between 0 and 1).
 * @param {string} params.title the title for the viewer. false will use no title.
 * @param {object} params.numSlice {"X", "Y", "Z"} coordinates of the initial cut. false will use the middle of the volume.
 * @param {object} params.overlay object. If false, no overlay.
 * @param {number} params.overlay.opacity the opacity of the overlay.
 * @param {string|HTMLElement} params.overlay.sprite id of an img, or an img/canvas element (a canvas can be repainted, then call brain.refresh()).
 * @param {boolean} params.overlay.smooth turn on/off interpolation for this overlay, overriding params.smoothOverlay.
 * @param {function} params.overlay.getValue function (x, y) of a pixel of the overlay sprite, returning the value to display. If present, it replaces the colormap lookup.
 * @param {function} params.overlay.draw optional function (brain, type, rect) called after each panel is drawn on the main canvas, when this overlay is the current one, with type 'X', 'Y' or 'Z' and rect {x, y, width, height} the panel on the canvas. Used to draw on top of the slices, e.g. parcel outlines (see brainspriteParcels).
 * @param {string|HTMLElement} params.canvas id of the canvas, or the canvas element.
 * @param {string|HTMLElement} params.sprite id of the background img, or the img element.
 * @param {string} params.onclick command to call on click.
 * @param {object} params.colormap object. if false, no colormap.
 * @param {boolean} params.nanValue unable to read values.
 * @param {boolean} params.radiological If true plot sections as a radiological view.
 * @param {string} params.view the panels to display: 'all' (default, three panels), 'sagittal', 'coronal' or 'axial'. The viewer also has a setView(view) method to switch views.
 * @param {boolean} params.showLR: If true, positions and left/right annotation are added to the plot.
 * @return {object} a brainsprite viewer object.
 */
function brainsprite (params) { // eslint-disable-line no-unused-vars
  // Backward compat: wrap single overlay in overlays array
  if (params.overlay && !params.overlays) {
    params.overlays = [params.overlay]
  }

  let brain = initBrain(params)
  brain = initCanvas(brain, params.canvas)
  brain = initSprite(brain, params.sprite, params.nbSlice)

  // Initialize all overlays
  brain.overlays = []
  if (params.overlays) {
    for (let i = 0; i < params.overlays.length; i++) {
      const ov = params.overlays[i]
      const initialized = initOverlay(ov, ov.nbSlice)
      if (ov.colorMap) {
        initialized.colorMap = initColorMap(ov.colorMap)
      }
      brain.overlays.push(initialized)
    }
  }
  brain.currentOverlay = typeof params.currentOverlay !== 'undefined' ? params.currentOverlay : 0
  brain.overlayKeys = params.overlayKeys || { prev: 'ArrowLeft', next: 'ArrowRight' }

  if (params.colorMap) {
    brain.colorMap = initColorMap(params.colorMap)
  };

  const getValue = function (rgb, colorMap) {
  // Extract the value associated with a voxel by looking up in a colormap.
    if (!colorMap) {
      return NaN
    }
    let ind = NaN
    let val = Infinity
    const nbColor = colorMap.canvas.width
    const cv = colorMap.context.getImageData(0, 0, nbColor, 1).data
    for (let xx = 0; xx < nbColor; xx++) {
      const dist = Math.abs(cv[xx * 4] - rgb[0]) + Math.abs(cv[xx * 4 + 1] - rgb[1]) + Math.abs(cv[xx * 4 + 2] - rgb[2])
      if (dist < val) {
        ind = xx
        val = dist
      }
    }

    return (ind * (colorMap.max - colorMap.min) / (nbColor - 1)) + colorMap.min
  }

  const overlayCut = function (index) {
    // Current cut in the grid of an overlay: X is the (visual) sagittal tile,
    // Y and Z the voxel indices
    const ov = brain.overlays[typeof index !== 'undefined' ? index : brain.currentOverlay]
    const ovn = ov.nbSlice
    const bn = brain.nbSlice
    return {
      X: mapIndex(toVisualX(brain.numSlice.X), bn.X, ovn.X),
      Y: mapIndex(brain.numSlice.Y, bn.Y, ovn.Y),
      Z: mapIndex(brain.numSlice.Z, bn.Z, ovn.Z)
    }
  }

  const overlayPosition = function (index) {
    // Pixel (x, y) of an overlay sprite under the current cut
    const ov = brain.overlays[typeof index !== 'undefined' ? index : brain.currentOverlay]
    const ovn = ov.nbSlice
    const cut = overlayCut(index)
    const col = Math.round(cut.X % ov.nbCol)
    const row = Math.round((cut.X - col) / ov.nbCol)
    return { x: col * ovn.Y + cut.Y, y: row * ovn.Z + ovn.Z - cut.Z - 1 }
  }

  const updateValue = function () {
    // Update voxel value
    const activeOverlay = brain.overlays && brain.overlays.length > 0
      ? brain.overlays[brain.currentOverlay]
      : null
    if (activeOverlay && !brain.nanValue) {
      try {
        const pos = overlayPosition()
        if (typeof activeOverlay.getValue === 'function') {
          brain.voxelValue = activeOverlay.getValue(pos.x, pos.y)
          return
        }
        brain.contextRead.clearRect(0, 0, 1, 1)
        brain.contextRead.drawImage(
          activeOverlay.sprite, pos.x, pos.y, 1, 1, 0, 0, 1, 1)
        const rgb = brain.contextRead.getImageData(0, 0, 1, 1).data
        if (rgb[3] === 0) {
          brain.voxelValue = NaN
        } else {
          const colorMap = activeOverlay.colorMap || brain.colorMap
          brain.voxelValue = getValue(rgb, colorMap)
        }
      } catch (err) {
        console.warn(err.message)
        brain.nanValue = true
        brain.voxelValue = NaN
      }
    } else {
      brain.voxelValue = NaN
    };
  }

  const mapIndex = function (i, nBg, nOv) {
    // Map a voxel index of the background grid to the overlay grid (edge-aligned FOV)
    return Math.min(nOv - 1, Math.floor((i + 0.5) * nOv / nBg))
  }

  const overlayPlanes = function (ov) {
    // Lazily create the in-memory plane canvases of an overlay
    if (!ov.planes) {
      const n = ov.nbSlice
      const make = function (w, h) {
        const canvas = document.createElement('canvas')
        canvas.width = w
        canvas.height = h
        return { canvas, context: canvas.getContext('2d') }
      }
      ov.planes = { X: make(n.Y, n.Z), Y: make(n.X, n.Z), Z: make(n.X, n.Y) }
      ov.planes.Z.context.rotate(-Math.PI / 2)
      ov.planes.Z.context.translate(-n.Y, 0)
    }
    return ov.planes
  }

  const drawOverlay = function (type) {
    // Composite the active overlay on the background plane, resampling the
    // overlay slice (native grid) to the background grid
    if (!brain.overlays || brain.overlays.length === 0) {
      return
    }
    const ov = brain.overlays[brain.currentOverlay]
    const n = ov.nbSlice
    const bn = brain.nbSlice
    const op = overlayPlanes(ov)[type]
    const target = brain.planes['context' + type]
    const cut = overlayCut()
    const oy = cut.Y
    const oz = cut.Z
    let wTarget, hTarget, wSrc, hSrc, xx

    op.context.save()
    op.context.setTransform(1, 0, 0, 1, 0, 0)
    op.context.clearRect(0, 0, op.canvas.width, op.canvas.height)
    op.context.restore()

    switch (type) {
      case 'X': {
        const vx = cut.X
        const posW = vx % ov.nbCol
        const posH = (vx - posW) / ov.nbCol
        op.context.drawImage(ov.sprite,
          posW * n.Y, posH * n.Z, n.Y, n.Z, 0, 0, n.Y, n.Z)
        wTarget = bn.Y; hTarget = bn.Z; wSrc = n.Y; hSrc = n.Z
        break
      }
      case 'Y':
        for (xx = 0; xx < n.X; xx++) {
          const posW = xx % ov.nbCol
          const posH = (xx - posW) / ov.nbCol
          op.context.drawImage(ov.sprite,
            posW * n.Y + oy, posH * n.Z, 1, n.Z, xx, 0, 1, n.Z)
        }
        wTarget = bn.X; hTarget = bn.Z; wSrc = n.X; hSrc = n.Z
        break
      default:
        for (xx = 0; xx < n.X; xx++) {
          const posW = xx % ov.nbCol
          const posH = (xx - posW) / ov.nbCol
          op.context.drawImage(ov.sprite,
            posW * n.Y, posH * n.Z + n.Z - oz - 1, n.Y, 1, 0, xx, n.Y, 1)
        }
        wTarget = bn.X; hTarget = bn.Y; wSrc = n.X; hSrc = n.Y
    }

    target.save()
    target.setTransform(1, 0, 0, 1, 0, 0)
    target.globalAlpha = ov.opacity
    target.imageSmoothingEnabled =
      typeof ov.smooth !== 'undefined' ? ov.smooth : brain.smoothOverlay
    target.drawImage(op.canvas, 0, 0, wSrc, hSrc, 0, 0, wTarget, hTarget)
    target.restore()
  }

  const drawOverlayHook = function (type) {
    // Let the active overlay draw on top of a panel of the main canvas, e.g.
    // parcel outlines, in the rectangle where the panel was drawn
    if (!brain.overlays || brain.overlays.length === 0) return
    const ov = brain.overlays[brain.currentOverlay]
    if (typeof ov.draw !== 'function' || !(brain.widthCanvas[type] > 0)) return
    ov.draw(brain, type, {
      x: brain.offsetCanvas[type],
      y: (brain.heightCanvas.max - brain.heightCanvas[type]) / 2,
      width: brain.widthCanvas[type],
      height: brain.heightCanvas[type]
    })
  }

  const vec3FromVec4Mat4Mul = function (result, mat4, vec4) {
    for (let r = 0; r < 3; ++r) {
      result[r] = vec4[0] * mat4[r][0] + vec4[1] * mat4[r][1] + vec4[2] * mat4[r][2] + vec4[3] * mat4[r][3]
    }
  }

  const toVisualX = function (voxelX) {
    return brain.radiological ? (brain.nbSlice.X - 1 - voxelX) : voxelX
  }
  const toVoxelX = function (visualX) {
    return brain.radiological ? (brain.nbSlice.X - 1 - visualX) : visualX
  }

  const coordVoxel = [0, 0, 0]
  const updateCoordinates = function () {
    vec3FromVec4Mat4Mul(coordVoxel, brain.affine,
      [brain.numSlice.X, brain.numSlice.Y, brain.numSlice.Z, 1])
    brain.coordinatesSlice.X = coordVoxel[0]
    brain.coordinatesSlice.Y = coordVoxel[1]
    brain.coordinatesSlice.Z = coordVoxel[2]
  }

  //* **********************//
  // Initialize the viewer //
  //* **********************//
  brain.init = function () {
    const nX = brain.nbSlice.X; const nY = brain.nbSlice.Y; const nZ = brain.nbSlice.Z

    brain.resize()

    // Draw the Master canvas
    brain.planes.canvasMaster.width = brain.sprite.width
    brain.planes.canvasMaster.height = brain.sprite.height
    brain.planes.contextMaster.globalAlpha = 1
    brain.planes.contextMaster.drawImage(brain.sprite,
      0, 0, brain.sprite.width, brain.sprite.height,
      0, 0, brain.sprite.width, brain.sprite.height)

    // Draw the X canvas (sagittal)
    brain.planes.canvasX = document.createElement('canvas')
    brain.planes.contextX = brain.planes.canvasX.getContext('2d')
    brain.planes.canvasX.width = nY
    brain.planes.canvasX.height = nZ

    // Draw the Y canvas (coronal)
    brain.planes.canvasY = document.createElement('canvas')
    brain.planes.contextY = brain.planes.canvasY.getContext('2d')
    brain.planes.canvasY.width = nX
    brain.planes.canvasY.height = nZ

    // Draw the Z canvas (axial)
    brain.planes.canvasZ = document.createElement('canvas')
    brain.planes.contextZ = brain.planes.canvasZ.getContext('2d')
    brain.planes.canvasZ.width = nX
    brain.planes.canvasZ.height = nY
    brain.planes.contextZ.rotate(-Math.PI / 2)
    brain.planes.contextZ.translate(-nY, 0)

    // Update value
    updateValue()

    // Update coordinates
    updateCoordinates()

    // Round up slice coordinates
    brain.numSlice.X = Math.round(brain.numSlice.X)
    brain.numSlice.Y = Math.round(brain.numSlice.Y)
    brain.numSlice.Z = Math.round(brain.numSlice.Z)
  }

  //* ******************//
  // Resize the viewer //
  //* ******************//
  brain.resize = function () {
    const clientWidth = brain.canvas.parentElement.clientWidth
    const nX = brain.nbSlice.X; const nY = brain.nbSlice.Y; const nZ = brain.nbSlice.Z

    // Calculate the width of the X, Y and Z slices in the canvas,
    // based on the width of its parent
    let newWidthCanvasX, newWidthCanvasY, newWidthCanvasZ
    if (brain.view === 'all') {
      newWidthCanvasX = Math.floor(clientWidth * (nY / (2 * nX + nY)))
      newWidthCanvasY = Math.floor(clientWidth * (nX / (2 * nX + nY)))
      newWidthCanvasZ = Math.floor(clientWidth * (nX / (2 * nX + nY)))
    } else {
      // A single panel takes the whole width, the others are hidden
      newWidthCanvasX = brain.panels[0] === 'X' ? clientWidth : 0
      newWidthCanvasY = brain.panels[0] === 'Y' ? clientWidth : 0
      newWidthCanvasZ = brain.panels[0] === 'Z' ? clientWidth : 0
    }

    // Return early if there are no actual changes in the canvas widths
    if (
      newWidthCanvasX === brain.widthCanvas.X &&
      newWidthCanvasY === brain.widthCanvas.Y &&
      newWidthCanvasZ === brain.widthCanvas.Z
    ) {
      return false
    }

    // Update the state
    brain.widthCanvas.X = newWidthCanvasX
    brain.widthCanvas.Y = newWidthCanvasY
    brain.widthCanvas.Z = newWidthCanvasZ
    brain.widthCanvas.max =
        Math.max(newWidthCanvasX,
          newWidthCanvasY,
          newWidthCanvasZ)

    // Update the height of the slices in the canvas,
    // based on width and image ratio
    brain.heightCanvas.X = Math.floor(brain.widthCanvas.X * nZ / nY)
    brain.heightCanvas.Y = Math.floor(brain.widthCanvas.Y * nZ / nX)
    brain.heightCanvas.Z = Math.floor(brain.widthCanvas.Z * nY / nX)
    brain.heightCanvas.max =
        Math.max(brain.heightCanvas.X,
          brain.heightCanvas.Y,
          brain.heightCanvas.Z)

    // Horizontal position of each panel in the canvas
    brain.offsetCanvas.X = 0
    brain.offsetCanvas.Y = brain.widthCanvas.X
    brain.offsetCanvas.Z = brain.widthCanvas.X + brain.widthCanvas.Y

    // Apply the width/height to the canvas, if necessary
    const widthAll =
        brain.widthCanvas.X + brain.widthCanvas.Y + brain.widthCanvas.Z
    if (brain.canvas.width !== widthAll) {
      brain.canvas.width = widthAll
      brain.canvas.height =
          Math.round((1 + brain.spaceFont) * brain.heightCanvas.max)
      brain.context.imageSmoothingEnabled = brain.smooth
    };

    // Size for fonts
    brain.sizeFontPixels =
        Math.round(brain.sizeFont * (brain.heightCanvas.max))

    // fonts
    brain.context.font = brain.sizeFontPixels + 'px Arial'

    return true
  }

  //* **************************************//
  // Draw a particular slice in the canvas //
  //* **************************************//
  brain.draw = function (slice, type) {
    // Hidden panels are not drawn
    if (brain.panels.indexOf(type) === -1) {
      return
    }

    // Panel carrying the title/value, and the one carrying the colorbar
    const titlePanel = brain.view === 'all' ? 'X' : brain.panels[0]
    const colorBarPanel = brain.view === 'all' ? 'Y' : brain.panels[0]
    const colorBarFrom = brain.view === 'all' ? 0.2 : 0.5
    const colorBarTo = brain.view === 'all' ? 0.8 : 0.9

    const drawTitleValue = function (panel) {
      const left = brain.offsetCanvas[panel] +
        Math.round(brain.widthCanvas[panel] / 10)
      // Draw the title
      if (brain.title) {
        brain.context.fillStyle = brain.colorFont
        brain.context.fillText(brain.title, left,
          Math.round((brain.heightCanvas.max * brain.heightColorBar) +
                        brain.sizeFontPixels / 4))
      }

      // Draw the value at current voxel
      if (brain.flagValue) {
        const value = isNaN(brain.voxelValue) ? 'no value' : 'value = ' + displayFloat(brain.voxelValue, brain.nbDecimals)
        brain.context.fillStyle = brain.colorFont
        brain.context.fillText(value, left,
          Math.round((brain.heightCanvas.max * brain.heightColorBar * 2) +
          (3 / 4) * (brain.sizeFontPixels)))
      }
    }

    const drawColorBar = function (panel, from, to) {
      if ((brain.colorMap) && (!brain.colorMap.hide)) {
        const offset = brain.offsetCanvas[panel]
        const width = brain.widthCanvas[panel]
        // draw the colorMap at screen resolution
        brain.context.drawImage(brain.colorMap.img,
          0, 0, brain.colorMap.img.width, 1, Math.round(offset +
          width * from), Math.round(brain.heightCanvas.max *
          brain.heightColorBar / 2), Math.round(width * (to - from)),
          Math.round(brain.heightCanvas.max * brain.heightColorBar))
        brain.context.fillStyle = brain.colorFont
        const labelMin = displayFloat(brain.colorMap.min, brain.nbDecimals)
        const labelMax = displayFloat(brain.colorMap.max, brain.nbDecimals)
        brain.context.fillText(labelMin, offset + (width * from) -
          brain.context.measureText(labelMin).width / 2,
        Math.round((brain.heightCanvas.max * brain.heightColorBar * 2) +
          (3 / 4) * (brain.sizeFontPixels)))
        brain.context.fillText(labelMax, offset + (width * to) -
          brain.context.measureText(labelMax).width / 2,
        Math.round((brain.heightCanvas.max * brain.heightColorBar * 2) +
          (3 / 4) * (brain.sizeFontPixels)))
      }
    }

    // Init variables
    const pos = {}; let coord; let coordWidth; let drawX
    const offX = Math.ceil((1 - brain.sizeCrosshair) * brain.nbSlice.X / 2)
    const offY = Math.ceil((1 - brain.sizeCrosshair) * brain.nbSlice.Y / 2)
    const offZ = Math.ceil((1 - brain.sizeCrosshair) * brain.nbSlice.Z / 2)
    const nY = brain.nbSlice.Y; const nZ = brain.nbSlice.Z; let xx

    // Now draw the slice
    switch (type) {
      case 'X':
        // Draw a sagittal slice in memory
        drawX = toVisualX(brain.numSlice.X)
        pos.XW = ((drawX) % brain.nbCol)
        pos.XH = (drawX - pos.XW) / brain.nbCol
        brain.planes.contextX.drawImage(brain.planes.canvasMaster,
          pos.XW * nY, pos.XH * nZ, nY, nZ,
          0, 0, nY, nZ)
        drawOverlay('X')

        // Add a crosshair
        if (brain.crosshair) {
          brain.planes.contextX.fillStyle = brain.colorCrosshair
          brain.planes.contextX.fillRect(
            brain.numSlice.Y, offZ, 1, nZ - 2 * offZ)
          brain.planes.contextX.fillRect(
            offY, nZ - brain.numSlice.Z - 1, nY - 2 * offY, 1)
        }

        // fill the slice with background color
        brain.context.fillStyle = brain.colorBackground
        brain.context.fillRect(brain.offsetCanvas.X, 0, brain.widthCanvas.X,
          brain.canvas.height)

        // Draw on the main canvas
        brain.context.drawImage(brain.planes.canvasX, 0, 0, nY, nZ, 0,
          (brain.heightCanvas.max - brain.heightCanvas.X) / 2,
          brain.widthCanvas.X, brain.heightCanvas.X)
        drawOverlayHook('X')

        // Add title and value, and colorbar
        if (type === titlePanel) {
          drawTitleValue(type)
        }
        if (brain.view !== 'all') {
          drawColorBar(type, colorBarFrom, colorBarTo)
        }

        // Add X coordinates on the slice
        if (brain.flagCoordinates) {
          coord = 'x = ' + Math.round(brain.coordinatesSlice.X)
          coordWidth = brain.context.measureText(coord).width
          brain.context.fillStyle = brain.colorFont
          brain.context.fillText(coord, brain.widthCanvas.X / 2 - coordWidth /
            2, Math.round(brain.canvas.height - (brain.sizeFontPixels / 2)))
        }
        break

      case 'Y':
        // Draw a single coronal slice at native resolution
        brain.context.fillStyle = brain.colorBackground
        brain.context.fillRect(brain.offsetCanvas.Y, 0, brain.widthCanvas.Y,
          brain.canvas.height)
        for (xx = 0; xx < brain.nbSlice.X; xx++) {
          const posW = (xx % brain.nbCol)
          const posH = (xx - posW) / brain.nbCol
          brain.planes.contextY.drawImage(brain.planes.canvasMaster,
            posW * brain.nbSlice.Y + brain.numSlice.Y, posH * brain.nbSlice.Z,
            1, brain.nbSlice.Z, xx, 0, 1, brain.nbSlice.Z)
        }
        drawOverlay('Y')

        // Add a crosshair
        if (brain.crosshair) {
          brain.planes.contextY.fillStyle = brain.colorCrosshair
          brain.planes.contextY.fillRect(toVisualX(brain.numSlice.X), offZ, 1,
            brain.nbSlice.Z - 2 * offZ)
          brain.planes.contextY.fillRect(offX, brain.nbSlice.Z -
            brain.numSlice.Z - 1, brain.nbSlice.X - 2 * offX, 1)
        }

        // Redraw the coronal slice in the canvas at screen resolution
        brain.context.drawImage(brain.planes.canvasY,
          0, 0, brain.nbSlice.X, brain.nbSlice.Z, brain.offsetCanvas.Y,
          (brain.heightCanvas.max - brain.heightCanvas.Y) / 2,
          brain.widthCanvas.Y, brain.heightCanvas.Y)
        drawOverlayHook('Y')

        // Add colorbar
        if (type === colorBarPanel) {
          drawColorBar(type, colorBarFrom, colorBarTo)
        }

        // Add title and value
        if (type === titlePanel) {
          drawTitleValue(type)
        }

        // Add Y coordinates on the slice
        if (brain.flagCoordinates) {
          brain.context.font = brain.sizeFontPixels + 'px Arial'
          brain.context.fillStyle = brain.colorFont
          coord = 'y = ' + Math.round(brain.coordinatesSlice.Y)
          coordWidth = brain.context.measureText(coord).width
          brain.context.fillText(coord, brain.offsetCanvas.Y +
          (brain.widthCanvas.Y / 2) - coordWidth / 2,
          Math.round(brain.canvas.height - (brain.sizeFontPixels / 2)))
        }

        if (brain.showLR) {
          const isRadiological = !!brain.radiological

          const paddingTop = Math.round(0.22 * brain.canvas.height)

          const { font, textAlign, textBaseline } = brain.context

          brain.context.font = `${brain.sizeFontPixels}px Arial`
          brain.context.textAlign = 'center'
          brain.context.textBaseline = 'middle'
          brain.context.fillStyle = brain.colorFont

          const labelLeft = isRadiological ? 'R' : 'L'
          const labelRight = isRadiological ? 'L' : 'R'

          const paddingRatio = 0.05 // 5% from each side
          const offsetX = brain.widthCanvas.Y * paddingRatio

          brain.context.fillText(labelLeft, brain.offsetCanvas.Y + offsetX, paddingTop)
          brain.context.fillText(labelRight, brain.offsetCanvas.Y + brain.widthCanvas.Y - offsetX, paddingTop)

          brain.context.font = font
          brain.context.textAlign = textAlign
          brain.context.textBaseline = textBaseline
        }

        break

      case 'Z':
        // Draw a single axial slice at native resolution
        brain.context.fillStyle = brain.colorBackground
        brain.context.fillRect(brain.offsetCanvas.Z, 0,
          brain.widthCanvas.Z, brain.canvas.height)
        for (xx = 0; xx < brain.nbSlice.X; xx++) {
          const posW = (xx % brain.nbCol)
          const posH = (xx - posW) / brain.nbCol
          brain.planes.contextZ.drawImage(brain.planes.canvasMaster,
            posW * brain.nbSlice.Y, posH * brain.nbSlice.Z + brain.nbSlice.Z -
            brain.numSlice.Z - 1, brain.nbSlice.Y, 1, 0, xx, brain.nbSlice.Y, 1)
        }
        drawOverlay('Z')

        // Add a crosshair
        if (brain.crosshair) {
          brain.planes.contextZ.fillStyle = brain.colorCrosshair
          brain.planes.contextZ.fillRect(offY, toVisualX(brain.numSlice.X),
            brain.nbSlice.Y - 2 * offY, 1)
          brain.planes.contextZ.fillRect(brain.numSlice.Y, offX, 1,
            brain.nbSlice.X - 2 * offX)
        }

        // Redraw the axial slice in the canvas at screen resolution
        brain.context.drawImage(brain.planes.canvasZ,
          0, 0, brain.nbSlice.X, brain.nbSlice.Y, brain.offsetCanvas.Z,
          (brain.heightCanvas.max -
          brain.heightCanvas.Z) / 2, brain.widthCanvas.Z, brain.heightCanvas.Z)
        drawOverlayHook('Z')

        // Add title and value, and colorbar
        if (type === titlePanel) {
          drawTitleValue(type)
        }
        if (type === colorBarPanel) {
          drawColorBar(type, colorBarFrom, colorBarTo)
        }

        // Add Z coordinates on the slice
        if (brain.flagCoordinates) {
          coord = 'z = ' + Math.round(brain.coordinatesSlice.Z)
          coordWidth = brain.context.measureText(coord).width
          brain.context.fillStyle = brain.colorFont
          brain.context.fillText(coord, brain.offsetCanvas.Z +
          (brain.widthCanvas.Z / 2) - coordWidth / 2,
          Math.round(brain.canvas.height - (brain.sizeFontPixels / 2)))
        }

        if (brain.showLR) {
          const isRadiological = !!brain.radiological

          const paddingTop = Math.round(0.22 * brain.canvas.height)

          const { font, textAlign, textBaseline } = brain.context

          brain.context.font = `${brain.sizeFontPixels}px Arial`
          brain.context.textAlign = 'center'
          brain.context.textBaseline = 'middle'
          brain.context.fillStyle = brain.colorFont

          const labelLeft = isRadiological ? 'R' : 'L'
          const labelRight = isRadiological ? 'L' : 'R'

          const paddingRatio = 0.05 // 5% from each side
          const offsetX = brain.widthCanvas.Z * paddingRatio

          brain.context.fillText(labelLeft, brain.offsetCanvas.Z + offsetX, paddingTop)
          brain.context.fillText(labelRight, brain.offsetCanvas.Z + brain.widthCanvas.Z - offsetX, paddingTop)

          brain.context.font = font
          brain.context.textAlign = textAlign
          brain.context.textBaseline = textBaseline
        }
    }
  }

  // In case of click, update brain slices
  brain.clickBrain = function (e) {
    const rect = brain.canvas.getBoundingClientRect()
    let xx = e.clientX - rect.left
    const yy = e.clientY - rect.top

    // Find the visible panel under the cursor (hidden panels have width 0)
    let panel = null
    brain.panels.forEach(function (p) {
      if (xx >= brain.offsetCanvas[p] &&
          xx < brain.offsetCanvas[p] + brain.widthCanvas[p]) {
        panel = p
      }
    })
    if (panel === null) {
      return
    }
    xx = xx - brain.offsetCanvas[panel]

    if (panel === 'X') {
      const sy = Math.round((brain.nbSlice.Y - 1) * (xx / brain.widthCanvas.X))
      const sz = Math.round((brain.nbSlice.Z - 1) * (((brain.heightCanvas.max +
        brain.heightCanvas.X) / 2) - yy) / brain.heightCanvas.X)
      brain.numSlice.Y = Math.max(Math.min(sy, brain.nbSlice.Y - 1), 0)
      brain.numSlice.Z = Math.max(Math.min(sz, brain.nbSlice.Z - 1), 0)
    } else if (panel === 'Y') {
      const visualX = Math.round((brain.nbSlice.X - 1) * (xx / brain.widthCanvas.Y))
      const sx = toVoxelX(visualX)
      const sz = Math.round((brain.nbSlice.Z - 1) * (((brain.heightCanvas.max +
        brain.heightCanvas.Y) / 2) - yy) / brain.heightCanvas.Y)
      brain.numSlice.X = Math.max(Math.min(sx, brain.nbSlice.X - 1), 0)
      brain.numSlice.Z = Math.max(Math.min(sz, brain.nbSlice.Z - 1), 0)
    } else {
      const visualX = Math.round((brain.nbSlice.X - 1) * (xx / brain.widthCanvas.Z))
      const sx = toVoxelX(visualX)
      const sy = Math.round((brain.nbSlice.Y - 1) * (((brain.heightCanvas.max +
        brain.heightCanvas.Z) / 2) - yy) / brain.heightCanvas.Z)
      brain.numSlice.X = Math.max(Math.min(sx, brain.nbSlice.X - 1), 0)
      brain.numSlice.Y = Math.max(Math.min(sy, brain.nbSlice.Y - 1), 0)
    };
    // Update value
    updateValue()

    // Update coordinates
    updateCoordinates()

    // Redraw slices
    brain.drawAll()
    if (brain.onclick) {
      brain.onclick(e)
    };
  }

  // Switch the displayed view ('all', 'sagittal', 'coronal' or 'axial')
  brain.setView = function (view) {
    checkView(view)
    brain.view = view
    brain.panels = VIEW_PANELS[view]
    // Force resize() to recompute the layout
    brain.widthCanvas.X = 0
    brain.widthCanvas.Y = 0
    brain.widthCanvas.Z = 0
    brain.resize()
    brain.drawAll()
  }

  brain.drawAll = function () {
    brain.draw(brain.numSlice.X, 'X')
    brain.draw(brain.numSlice.Y, 'Y')
    brain.draw(brain.numSlice.Z, 'Z')
  }

  // Pixel of an overlay sprite under the crosshair
  brain.overlayPosition = overlayPosition

  // Current cut in the grid of an overlay: {X: sagittal tile, Y, Z}
  brain.overlayCut = overlayCut

  // Re-read the value under the crosshair and redraw, e.g. after an overlay
  // canvas was repainted
  brain.refresh = function () {
    updateValue()
    brain.drawAll()
  }

  // Attach a listener for clicks
  brain.canvas.addEventListener('click', brain.clickBrain, false)

  // Attach a listener on mouse down
  brain.canvas.addEventListener('mousedown', function () {
    brain.canvas.addEventListener('mousemove', brain.clickBrain, false)
  }, false)

  // Detach the listener on mouse up
  brain.canvas.addEventListener('mouseup', function () {
    brain.canvas.removeEventListener('mousemove', brain.clickBrain, false)
  }, false)

  // Draw all slices when background/overlay are loaded
  brain.sprite.addEventListener('load', function () {
    brain.init()
    brain.drawAll()
  })
  if (brain.overlays) {
    for (let i = 0; i < brain.overlays.length; i++) {
      brain.overlays[i].sprite.addEventListener('load', function () {
        brain.init()
        brain.drawAll()
      })
    }
  }

  // Switch to a different overlay by index
  brain.setCurrentOverlay = function (index) {
    if (!brain.overlays || index < 0 || index >= brain.overlays.length) return
    brain.currentOverlay = index
    // Swap to per-overlay colormap if present, otherwise keep global
    if (brain.overlays[index].colorMap) {
      brain.colorMap = brain.overlays[index].colorMap
    }
    brain.init()
    brain.drawAll()
  }

  // Keyboard navigation between overlays
  if (brain.overlays && brain.overlays.length > 1) {
    document.addEventListener('keydown', function (e) {
      if (e.key === brain.overlayKeys.next) {
        brain.setCurrentOverlay(brain.currentOverlay + 1)
      } else if (e.key === brain.overlayKeys.prev) {
        brain.setCurrentOverlay(brain.currentOverlay - 1)
      }
    })
  }

  // Init the viewer
  brain.init()

  // Draw all slices
  brain.drawAll()

  window.addEventListener('resize', function () {
    if (brain.resize()) {
      brain.drawAll()
    }
  })

  return brain
}

/**
 * Parcel overlay: a label sprite recoloured on demand with one value per parcel.
 *
 * The label sprite follows the brainsprite sprite layout. Pixel value 0 is the
 * background; a parcel with label L (1, 2, ...) is stored as R = L & 255,
 * G = (L >> 8) & 255, B = L >> 16, A = 255, without interpolation (see the
 * python function save_label_sprite). The returned canvas is meant to be used
 * as the sprite of an overlay of brainsprite(), with smooth set to false.
 *
 * @param {object} params.labels id of an img, or an img/canvas element (already loaded), holding the label sprite.
 * @param {object} params.colorMap id of an img, or an img/canvas element, holding the colormap. Only the first row of pixels is used.
 * @param {number} params.min value mapped to the first color of the colormap.
 * @param {number} params.max value mapped to the last color of the colormap.
 * @param {number} params.missing optional value which is painted transparent.
 * @param {number} params.threshold values with an absolute value below the threshold are transparent (default 0).
 * @param {Array<string>} params.names optional names of the parcels: names[label - 1] is the name of a parcel. A parcel without a name (beyond the list, null or empty) is called "parcel {label}".
 * @param {object} params.outline optional borders of all parcels, drawn as lines over the slices: {color, width}, with color a CSS color (default '#000') and width in canvas pixels (default 1). Needs draw: parcels.drawOutline in the overlay.
 * @param {object} params.outlineHighlight optional outline of a single parcel: {label, color, width}, with label a label (1, 2, ...) or 'crosshair' for the parcel under the crosshair, color a CSS color (default '#fff') and width in canvas pixels (default 2). Unlike the highlight of paint, it does not hide the value of the parcel.
 * @return {object} {canvas, nbLabels, paint(values, opts), labelAt(x, y), pick(brain, index), getValue(x, y), name(label), drawOutline, setOutline(opts), outlineSegments(brain, type, label)}.
 *   paint: values[label - 1] is the value of a parcel. opts may override min, max, threshold and set highlight {label, color}, with color a CSS color string or [r, g, b].
 *   paintBetween(values0, values1, alpha, opts): paint the linear mixture (1 - alpha) * values0 + alpha * values1, e.g. for a time point between two volumes. A parcel missing (NaN or params.missing) in either array is transparent, except when alpha is 0 (only values0 counts) or 1 (only values1 counts). The value reported by getValue is the mixed value.
 *   labelAt: label at a pixel of the sprite, 0 for background.
 *   pick: label under the crosshair of a brain viewer, for the overlay with this index (default: current).
 *   getValue: last painted value at a pixel of the sprite, NaN for none. Can be used as the getValue of an overlay.
 *   name: name of a parcel (see params.names), an empty string for the background (label 0).
 *   drawOutline: draw the outlines (params.outline and params.outlineHighlight) on a panel. Pass it as the draw function of the overlay.
 *   setOutline: change the outlines, with opts {outline, outlineHighlight} as in params; false removes one, a key left out is kept. Call brain.refresh() after.
 *   outlineSegments: the borders on a panel ('X', 'Y' or 'Z') of a brain viewer, as a Float32Array of segments x0, y0, x1, y1 in voxels of the displayed slice of the overlay, (0, 0) at the top left corner. With a label, only the border of that parcel; without, the borders of all parcels.
 */
function brainspriteParcels (params) { // eslint-disable-line no-unused-vars
  const src = resolveElement(params.labels)
  const width = src.naturalWidth || src.width
  const height = src.naturalHeight || src.height

  // Decode the label sprite once
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d', { willReadFrequently: true })
  context.drawImage(src, 0, 0)
  let rgba
  try {
    rgba = context.getImageData(0, 0, width, height).data
  } catch (err) {
    if (err.name === 'SecurityError') {
      throw new Error('brainspriteParcels cannot read the label sprite: the page must be ' +
        'served over http from the same origin as the image, not opened from a file.')
    }
    throw err
  }
  const nbPixel = width * height
  let nbLabels = 0
  let nbForeground = 0
  for (let p = 0; p < nbPixel; p++) {
    const label = rgba[4 * p] | (rgba[4 * p + 1] << 8) | (rgba[4 * p + 2] << 16)
    if (label > 0) {
      nbForeground++
      if (label > nbLabels) nbLabels = label
    }
  }
  const labels = nbLabels > 65535 ? new Uint32Array(nbPixel) : new Uint16Array(nbPixel)
  const foreground = new Uint32Array(nbForeground)
  for (let p = 0, f = 0; p < nbPixel; p++) {
    const label = rgba[4 * p] | (rgba[4 * p + 1] << 8) | (rgba[4 * p + 2] << 16)
    if (label > 0) {
      labels[p] = label
      foreground[f++] = p
    }
  }

  // Read the colormap (first row)
  const cmSrc = resolveElement(params.colorMap)
  const cmCanvas = document.createElement('canvas')
  const nbColor = cmSrc.naturalWidth || cmSrc.width
  cmCanvas.width = nbColor
  cmCanvas.height = 1
  const cmContext = cmCanvas.getContext('2d', { willReadFrequently: true })
  cmContext.drawImage(cmSrc, 0, 0, nbColor, 1, 0, 0, nbColor, 1)
  const colors = cmContext.getImageData(0, 0, nbColor, 1).data

  // Output
  const output = context.createImageData(width, height)
  const out32 = new Uint32Array(output.data.buffer)
  const table8 = new Uint8ClampedArray(4 * (nbLabels + 1))
  const table32 = new Uint32Array(table8.buffer)
  const last = new Float64Array(nbLabels + 1).fill(NaN)
  const mixed = new Float64Array(nbLabels)

  const toRGB = function (color) {
    if (typeof color !== 'string') return color
    const c = document.createElement('canvas').getContext('2d')
    c.fillStyle = color
    c.fillRect(0, 0, 1, 1)
    return c.getImageData(0, 0, 1, 1).data
  }

  const parcels = {
    canvas,
    nbLabels,
    paint: function (values, opts) {
      const o = Object.assign({}, params, opts)
      const threshold = typeof o.threshold !== 'undefined' ? o.threshold : 0
      const scale = (nbColor - 1) / (o.max - o.min)
      table32.fill(0)
      last.fill(NaN)
      const n = Math.min(nbLabels, values.length)
      for (let i = 0; i < n; i++) {
        const v = values[i]
        if (v !== v || v === o.missing || Math.abs(v) < threshold) continue // eslint-disable-line no-self-compare
        let ind = Math.round((v - o.min) * scale)
        ind = ind < 0 ? 0 : (ind > nbColor - 1 ? nbColor - 1 : ind)
        table8[4 * (i + 1)] = colors[4 * ind]
        table8[4 * (i + 1) + 1] = colors[4 * ind + 1]
        table8[4 * (i + 1) + 2] = colors[4 * ind + 2]
        table8[4 * (i + 1) + 3] = 255
        last[i + 1] = v
      }
      if (o.highlight && o.highlight.label >= 1 && o.highlight.label <= nbLabels) {
        const rgb = toRGB(o.highlight.color)
        const k = 4 * o.highlight.label
        table8[k] = rgb[0]
        table8[k + 1] = rgb[1]
        table8[k + 2] = rgb[2]
        table8[k + 3] = 255
      }
      for (let f = 0; f < nbForeground; f++) {
        const p = foreground[f]
        out32[p] = table32[labels[p]]
      }
      context.putImageData(output, 0, 0)
    },
    paintBetween: function (values0, values1, alpha, opts) {
      if (alpha <= 0) return parcels.paint(values0, opts)
      if (alpha >= 1) return parcels.paint(values1, opts)
      const o = Object.assign({}, params, opts)
      const n = Math.min(nbLabels, values0.length, values1.length)
      for (let i = 0; i < n; i++) {
        const a = values0[i]
        const b = values1[i]
        mixed[i] = (a === o.missing || b === o.missing)
          ? NaN
          : (1 - alpha) * a + alpha * b
      }
      parcels.paint(mixed.subarray(0, n), opts)
    },
    labelAt: function (x, y) {
      if (x < 0 || y < 0 || x >= width || y >= height) return 0
      return labels[y * width + x]
    },
    pick: function (brain, index) {
      const pos = brain.overlayPosition(index)
      return parcels.labelAt(pos.x, pos.y)
    },
    getValue: function (x, y) {
      const label = parcels.labelAt(x, y)
      return label === 0 ? NaN : last[label]
    },
    name: function (label) {
      if (!(label >= 1)) return ''
      const name = (params.names || [])[label - 1]
      return (name === undefined || name === null || name === '') ? 'parcel ' + label : String(name)
    },
    drawOutline: function (brain, type, rect) {
      const index = overlayIndex(brain)
      if (index < 0) return
      const ctx = brain.context
      const layers = [[outline, undefined]]
      if (outlineHighlight) {
        const label = outlineHighlight.label === 'crosshair'
          ? parcels.pick(brain, index)
          : outlineHighlight.label
        layers.push([outlineHighlight, label])
      }
      for (let k = 0; k < layers.length; k++) {
        const style = layers[k][0]
        const label = layers[k][1]
        if (!style || (label !== undefined && !(label >= 1 && label <= nbLabels))) continue
        const seg = segmentsOf(brain, index, type, label)
        if (seg.length === 0) continue
        const sx = rect.width / sliceSize.w
        const sy = rect.height / sliceSize.h
        ctx.save()
        ctx.beginPath()
        ctx.rect(rect.x, rect.y, rect.width, rect.height)
        ctx.clip()
        ctx.beginPath()
        for (let i = 0; i < seg.length; i += 4) {
          ctx.moveTo(rect.x + seg[i] * sx, rect.y + seg[i + 1] * sy)
          ctx.lineTo(rect.x + seg[i + 2] * sx, rect.y + seg[i + 3] * sy)
        }
        ctx.lineWidth = style.width
        ctx.strokeStyle = style.color
        ctx.lineCap = 'square'
        ctx.stroke()
        ctx.restore()
      }
    },
    setOutline: function (opts) {
      if (typeof opts.outline !== 'undefined') outline = outlineStyle(opts.outline, '#000', 1)
      if (typeof opts.outlineHighlight !== 'undefined') {
        outlineHighlight = outlineStyle(opts.outlineHighlight, '#fff', 2)
        highlightCache = {}
      }
    },
    outlineSegments: function (brain, type, label) {
      const index = overlayIndex(brain)
      return index < 0 ? new Float32Array(0) : segmentsOf(brain, index, type, label)
    }
  }

  // Outlines
  const outlineStyle = function (style, color, width) {
    if (!style) return null
    return Object.assign({ color, width }, style)
  }
  let outline = outlineStyle(params.outline, '#000', 1)
  let outlineHighlight = outlineStyle(params.outlineHighlight, '#fff', 2)
  const outlineCache = new Map() // borders of all parcels, by panel and slice
  let highlightCache = {} // borders of one parcel, by panel: {key, segments}
  let slice = new Uint32Array(0)
  const sliceSize = { w: 0, h: 0 }

  const overlayIndex = function (brain) {
    // Index of the overlay of the viewer which displays these parcels
    for (let i = 0; i < brain.overlays.length; i++) {
      if (brain.overlays[i].sprite === canvas) return i
    }
    return -1
  }

  const sliceLabels = function (ov, cut, type) {
    // The labels of the displayed slice of a panel, in display orientation
    // (row-major, top row first), following drawOverlay of the viewer
    const n = ov.nbSlice
    const nbCol = ov.nbCol
    let w, h
    if (type === 'X') {
      w = n.Y; h = n.Z
    } else if (type === 'Y') {
      w = n.X; h = n.Z
    } else {
      w = n.X; h = n.Y
    }
    if (slice.length < w * h) slice = new Uint32Array(w * h)
    sliceSize.w = w
    sliceSize.h = h
    if (type === 'X') {
      const posW = cut.X % nbCol
      const posH = (cut.X - posW) / nbCol
      for (let j = 0; j < h; j++) {
        const base = (posH * n.Z + j) * width + posW * n.Y
        for (let i = 0; i < w; i++) slice[j * w + i] = labels[base + i]
      }
    } else if (type === 'Y') {
      for (let xx = 0; xx < w; xx++) {
        const posW = xx % nbCol
        const posH = (xx - posW) / nbCol
        const x = posW * n.Y + cut.Y
        for (let j = 0; j < h; j++) slice[j * w + xx] = labels[(posH * n.Z + j) * width + x]
      }
    } else {
      // the axial plane is the row nZ - Z - 1 of each tile, rotated by -90 degrees
      for (let xx = 0; xx < w; xx++) {
        const posW = xx % nbCol
        const posH = (xx - posW) / nbCol
        const base = (posH * n.Z + n.Z - cut.Z - 1) * width + posW * n.Y
        for (let r = 0; r < h; r++) slice[r * w + xx] = labels[base + n.Y - 1 - r]
      }
    }
  }

  const segments = function (w, h, label) {
    // Unit edges between 4-neighbours of the slice with different labels
    // (label undefined), or with exactly one side equal to label; collinear
    // runs are merged. Edges on the border of the slice are not outlined.
    const out = []
    const edge = function (a, b) {
      return label === undefined ? a !== b : (a === label) !== (b === label)
    }
    // horizontal edges, between rows j - 1 and j, at y = j
    for (let j = 1; j < h; j++) {
      let start = -1
      for (let i = 0; i <= w; i++) {
        const on = i < w && edge(slice[(j - 1) * w + i], slice[j * w + i])
        if (on && start < 0) start = i
        if (!on && start >= 0) {
          out.push(start, j, i, j)
          start = -1
        }
      }
    }
    // vertical edges, between columns i - 1 and i, at x = i
    for (let i = 1; i < w; i++) {
      let start = -1
      for (let j = 0; j <= h; j++) {
        const on = j < h && edge(slice[j * w + i - 1], slice[j * w + i])
        if (on && start < 0) start = j
        if (!on && start >= 0) {
          out.push(i, start, i, j)
          start = -1
        }
      }
    }
    return new Float32Array(out)
  }

  const segmentsOf = function (brain, index, type, label) {
    // Cached borders of a panel of a viewer
    const ov = brain.overlays[index]
    const cut = brain.overlayCut(index)
    const n = ov.nbSlice
    const key = type + ':' + cut[type] + ':' + n.X + ':' + n.Y + ':' + n.Z
    let seg
    if (label === undefined) {
      seg = outlineCache.get(key)
      if (!seg) {
        sliceLabels(ov, cut, type)
        seg = segments(sliceSize.w, sliceSize.h)
        outlineCache.set(key, seg)
      }
    } else {
      const hkey = key + ':' + label
      const cached = highlightCache[type]
      if (cached && cached.key === hkey) {
        seg = cached.segments
      } else {
        sliceLabels(ov, cut, type)
        seg = segments(sliceSize.w, sliceSize.h, label)
        highlightCache[type] = { key: hkey, segments: seg }
      }
    }
    // the size of the slice, also for a cached result
    sliceSize.w = type === 'X' ? n.Y : n.X
    sliceSize.h = type === 'Z' ? n.Y : n.Z
    return seg
  }
  return parcels
}
