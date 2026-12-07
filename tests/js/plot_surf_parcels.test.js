const template = require('./template.js')

const file = 'plot_surf_parcels.html'
template.fullTest(file,
  { x: 8, y: 8, width: 800, height: 700 },
  // extra assertions, run in the page
  (getPage) => {
    // the viewer lives in an iframe
    const frame = () => getPage().frames().find((f) => f !== getPage().mainFrame())

    it('decodes the labels exactly', async () => {
      const result = await frame().evaluate(() => ({
        found: window.parcels.nbLabels,
        expected: window.expectedNbLabels
      }))
      expect(result.expected).toBeGreaterThan(255)
      expect(result.found).toBe(result.expected)
    })

    it('picks the parcel computed by python', async () => {
      const result = await frame().evaluate(() => ({
        label: window.parcels.pick(window.brain),
        expected: window.expectedLabel
      }))
      expect(result.expected).toBeGreaterThan(0)
      expect(result.label).toBe(result.expected)
    })

    it('outlines the parcel under the crosshair on the surface', async () => {
      const result = await frame().evaluate(() => {
        const brain = window.brain
        const parcels = window.parcels
        const label = parcels.pick(brain)
        parcels.setOutline({ outlineHighlight: { label: 'crosshair', color: '#ff00ff', width: 2 } })
        brain.refresh()
        const d = brain.context.getImageData(0, 0, brain.canvas.width, brain.canvas.height).data
        let pixels = 0
        for (let i = 0; i < d.length; i += 4) {
          if (d[i] === 255 && d[i + 1] === 0 && d[i + 2] === 255) pixels++
        }
        parcels.setOutline({ outlineHighlight: { label: 'crosshair', color: '#ffffff', width: 2 } })
        brain.refresh()
        return { label, segments: parcels.outlineSegments(brain, 'X', label).length, pixels }
      })
      expect(result.label).toBeGreaterThan(0)
      expect(result.segments).toBeGreaterThan(0)
      expect(result.pixels).toBeGreaterThan(0)
    })
  }
)
