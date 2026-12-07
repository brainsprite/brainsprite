# Getting started

## Why brainsprite?

Brainsprite viewers are designed to be elements on a web dashboard: they load fast,
and can easily be interfaced with other interactive elements.
The brainsprite javascript library is thus as small and fast as possible, while
the heavy lifting of data preparation is done through a python library.

## HTML code
![](./_static/sprite_small.jpg)

Brainsprite works from a sprite image (also known as a mosaic) such as the one
above.The first thing to do is to add a div in an html document with an empty
canvas (which will be populated with the viewer) as well as the sprite image,
which is hidden:
```html
<div>
    <canvas id="3Dviewer">
    <img id="spriteImg" class="hidden" src="sprite.jpg">
</div>
```

## Javascript code
Then you include the brainsprite minified library (and jquery for the
`$( window ).load(function()` instruction below, although brainsprite itself
does not use jquery):
```html
<script type="text/javascript" src="https://code.jquery.com/jquery-3.5.0.min.js"></script>
<script type="text/javascript" src="brainsprite.min.js"></script>
```

Finally, once the page is loaded, brainsprite is called to create a
`brain` object. The parameters brainsprite are used to tweak the appearance of
the viewer, as well as specify important meta-data which cannot be inferred from
the sprite, such as the size of each slice (in pixel):
```html
 <script>
  $( window ).load(function() {
    var brain = brainsprite({
      canvas: "3Dviewer",
      sprite: "spriteImg",
      nbSlice: { 'Y':233 , 'Z':189 }
    });
  });
  </script>
```
Other important parameters are:
 * `canvas`: the ID of the canvas where the brain slices will be added;
 * `sprite`: the ID of the sprite image;

The call to `brainsprite` will automatically generate a brain viewer, just like
this one:
<iframe src="_static/example_basic.html" width=500 height=200 style="padding:0; border:0; display: block; margin-left: auto; margin-right: auto"></iframe>

## Parcel overlays

To show one value per parcel of a parcellation (hundreds of parcels, many time
points), store the parcel *labels* once as an image, and recolour them in the
browser from a list of values. The python function `save_label_sprite` writes
the label sprite, and the javascript function `brainspriteParcels` paints it:

```js
// names is optional: names[label - 1] is the name of a parcel, and a parcel
// without a name is called "parcel {label}"
const parcels = brainspriteParcels({ labels: 'labels', colorMap: 'cm', min: -4, max: 4, names })
const brain = brainsprite({
  // ... the usual parameters, and an overlay using the painted canvas
  overlays: [{ sprite: parcels.canvas, nbSlice, smooth: false, getValue: parcels.getValue }],
  // the name of the parcel under the crosshair
  onclick: () => console.log(parcels.name(parcels.pick(brain)))
})
parcels.paint(values) // values[label - 1] is the value of a parcel
brain.refresh()

// between two time points: paint the linear mixture of two arrays of values
parcels.paintBetween(values0, values1, 0.25)
brain.refresh()
```

Parcels can also be outlined, with lines drawn over the slices, so that the
value of a parcel stays visible. `outline` draws the borders of all parcels, and
`outlineHighlight` the border of one parcel, given by its label or by
`'crosshair'` for the parcel under the crosshair. Widths are in pixels of the
canvas. The overlay needs `draw: parcels.drawOutline`:

```js
const parcels = brainspriteParcels({
  labels: 'labels', colorMap: 'cm', min: -4, max: 4,
  outline: { color: '#000', width: 1 },
  outlineHighlight: { label: 'crosshair', color: '#fff', width: 2 }
})
const brain = brainsprite({
  overlays: [{ sprite: parcels.canvas, nbSlice, smooth: false,
               getValue: parcels.getValue, draw: parcels.drawOutline }]
})
// change the outlines (false removes one), then redraw
parcels.setOutline({ outline: false })
brain.refresh()
```

The page needs to be served over http, or the label sprite embedded as a data
URI, so that the browser lets the script read the pixels of the image. See the
`plot_parcels` tutorial for a complete example, which also plots the time series
of the clicked parcel, with the time in TR and in seconds.

## Python code

The brainsprite python library uses [nilearn](https://nilearn.github.io/) in
order to generate the sprites, as well as the html and javascript code required
above. This code can be inserted into an html page template based on the
[tempita](https://pypi.org/project/Tempita/) library. Altogether, adding a
brain viewer to a webpage only takes a few lines of python. Check the tutorials
to learn more about the syntax.
