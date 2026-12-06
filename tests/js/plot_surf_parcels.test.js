const template = require('./template.js')

const file = 'plot_surf_parcels.html'
template.fullTest(file,
  { x: 8, y: 8, width: 800, height: 700 },
  // extra assertions, run in the page
  (getPage) => {
    // the viewer is in the page itself
    const frame = () => getPage()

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
  }
)
