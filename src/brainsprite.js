function displayFloat (v, nbDecimals) {
  const str = parseFloat(v).toFixed(nbDecimals)
  return str.indexOf('.') === -1 ? str + '.' : str.replace(/0+$/, '')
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
  brain.canvas = document.getElementById(canvas)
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

  brain.sprite = document.getElementById(sprite)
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

function initOverlay (brain, sprite, nbSlice) {
  // Initialize the overlay canvas - for internal use

  brain.overlay.opacity = typeof brain.overlay.opacity !== 'undefined' ? brain.overlay.opacity : 1
  brain.overlay.sprite = document.getElementById(sprite)
  brain.overlay.nbCol = brain.overlay.sprite.width / nbSlice.Y
  brain.overlay.nbRow = brain.overlay.sprite.height / nbSlice.Z
  brain.overlay.nbSlice = {
    X: typeof nbSlice.X !== 'undefined'
      ? nbSlice.X
      : brain.overlay.nbCol * brain.overlay.nbRow,
    Y: nbSlice.Y,
    Z: nbSlice.Z
  }

  return brain
}

function initColorMap (colorMap) {
  // Initialize the color map - for internal use.
  colorMap.hide =
    typeof colorMap.hide !== 'undefined' ? colorMap.hide : false
  colorMap.img = document.getElementById(colorMap.img)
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
 * @param {string} params.onclick command to call on click.
 * @param {object} params.colormap object. if false, no colormap.
 * @param {boolean} params.nanValue unable to read values.
 * @param {boolean} params.radiological If true plot sections as a radiological view.
 * @param {string} params.view the panels to display: 'all' (default, three panels), 'sagittal', 'coronal' or 'axial'. The viewer also has a setView(view) method to switch views.
 * @param {boolean} params.showLR: If true, positions and left/right annotation are added to the plot.
 * @return {object} a brainsprite viewer object.
 */
function brainsprite (params) { // eslint-disable-line no-unused-vars
  let brain = initBrain(params)
  brain = initCanvas(brain, params.canvas)
  brain = initSprite(brain, params.sprite, params.nbSlice)
  if (params.overlay) {
    brain = initOverlay(brain, params.overlay.sprite, params.overlay.nbSlice)
  };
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

  const updateValue = function () {
    // Update voxel value
    const pos = {}
    if (brain.overlay && !brain.nanValue) {
      try {
        const drawXValue = toVisualX(brain.numSlice.X)
        pos.XW = Math.round((drawXValue) % brain.nbCol)
        pos.XH = Math.round((drawXValue - pos.XW) / brain.nbCol)
        brain.contextRead.clearRect(0, 0, 1, 1)
        brain.contextRead.drawImage(
          brain.overlay.sprite,
          pos.XW * brain.nbSlice.Y + brain.numSlice.Y,
          pos.XH * brain.nbSlice.Z + brain.nbSlice.Z - brain.numSlice.Z - 1,
          1, 1, 0, 0, 1, 1)
        const rgb = brain.contextRead.getImageData(0, 0, 1, 1).data
        if (rgb[3] === 0) {
          brain.voxelValue = NaN
        } else {
          brain.voxelValue = getValue(rgb, brain.colorMap)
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
    if (brain.overlay) {
      // Draw the overlay on a canvas
      brain.planes.contextMaster.globalAlpha = brain.overlay.opacity
      brain.planes.contextMaster.drawImage(brain.overlay.sprite,
        0, 0, brain.overlay.sprite.width, brain.overlay.sprite.height,
        0, 0, brain.sprite.width, brain.sprite.height)
    };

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

  // Move the cut to the voxel indices {"X", "Y", "Z"}, as a click would.
  // Axes that are not specified are left unchanged.
  brain.setSlice = function (numSlice) {
    for (const axis of ['X', 'Y', 'Z']) {
      if (numSlice[axis] !== undefined) {
        brain.numSlice[axis] = Math.max(Math.min(
          Math.round(numSlice[axis]), brain.nbSlice[axis] - 1), 0)
      }
    }
    updateValue()
    updateCoordinates()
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
  if (brain.overlay) {
    brain.overlay.sprite.addEventListener('load', function () {
      brain.init()
      brain.drawAll()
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
