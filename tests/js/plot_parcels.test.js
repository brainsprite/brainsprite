const template = require('./template.js')

const file = 'plot_parcels.html'
template.fullTest(file,
  { x: 8, y: 8, width: 800, height: 400 },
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

    it('reads the painted value after repainting', async () => {
      const result = await frame().evaluate(() => {
        window.showFrame(7)
        const label = window.parcels.pick(window.brain)
        return { value: window.brain.voxelValue, expected: window.frames[7][label - 1] }
      })
      expect(result.value).toBe(result.expected)
    })

    it('interpolates between two time points', async () => {
      const result = await frame().evaluate(() => {
        const label = window.parcels.pick(window.brain)
        const a = window.frames[3][label - 1]
        const b = window.frames[4][label - 1]
        window.showFrame(3.25)
        const mixed = window.brain.voxelValue
        window.showFrame(4)
        return { mixed, expected: 0.75 * a + 0.25 * b, end: window.brain.voxelValue, b }
      })
      expect(result.mixed).toBeCloseTo(result.expected, 9)
      expect(result.end).toBe(result.b)
    })

    it('repaints quickly', async () => {
      const ms = await frame().evaluate(() => {
        const t0 = performance.now()
        const n = 20
        for (let i = 0; i < n; i++) {
          window.parcels.paint(window.frames[i % window.frames.length])
          window.brain.refresh()
        }
        return (performance.now() - t0) / n
      })
      console.log('paint + refresh: ' + ms.toFixed(1) + ' ms')
      expect(ms).toBeLessThan(100)
    })
  }
)
