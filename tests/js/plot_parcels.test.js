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

    it('outlines exactly the border of the picked parcel in each panel', async () => {
      const result = await frame().evaluate(() => {
        const brain = window.brain
        const parcels = window.parcels
        const label = parcels.pick(brain)
        // reference: fill the parcel with a unique color, and read the planes
        // of the overlay as drawn by the viewer, in display orientation
        parcels.paint(window.frames[0], { highlight: { label, color: [1, 2, 3] } })
        brain.refresh()
        const out = { label }
        for (const type of ['X', 'Y', 'Z']) {
          const plane = brain.overlays[0].planes[type].canvas
          const w = plane.width
          const h = plane.height
          const d = plane.getContext('2d').getImageData(0, 0, w, h).data
          const inside = (i, j) => i >= 0 && j >= 0 && i < w && j < h &&
            d[4 * (j * w + i)] === 1 && d[4 * (j * w + i) + 1] === 2 &&
            d[4 * (j * w + i) + 2] === 3 && d[4 * (j * w + i) + 3] === 255
          // the border edges of the reference, inside the slice
          let expected = 0
          for (let j = 0; j < h; j++) {
            for (let i = 0; i < w; i++) {
              if (i > 0 && inside(i - 1, j) !== inside(i, j)) expected++
              if (j > 0 && inside(i, j - 1) !== inside(i, j)) expected++
            }
          }
          // every unit edge of the segments separates the parcel from the rest
          const seg = parcels.outlineSegments(brain, type, label)
          let length = 0
          let wrong = 0
          for (let k = 0; k < seg.length; k += 4) {
            const [x0, y0, x1, y1] = seg.slice(k, k + 4)
            if (y0 === y1) {
              for (let i = x0; i < x1; i++) {
                length++
                if (inside(i, y0 - 1) === inside(i, y0)) wrong++
              }
            } else {
              for (let j = y0; j < y1; j++) {
                length++
                if (inside(x0 - 1, j) === inside(x0, j)) wrong++
              }
            }
          }
          out[type] = { expected, length, wrong }
        }
        window.showFrame(0)
        return out
      })
      expect(result.label).toBeGreaterThan(0)
      for (const type of ['X', 'Y', 'Z']) {
        expect(result[type].expected).toBeGreaterThan(0)
        expect(result[type].wrong).toBe(0)
        expect(result[type].length).toBe(result[type].expected)
      }
    })

    it('draws the outline of the picked parcel on the canvas', async () => {
      const result = await frame().evaluate(() => {
        const brain = window.brain
        const parcels = window.parcels
        // pixels of a unique color, in each panel
        const count = () => {
          const c = brain.context
          const counts = {}
          for (const type of ['X', 'Y', 'Z']) {
            const x = Math.round(brain.offsetCanvas[type])
            const w = Math.floor(brain.widthCanvas[type])
            const d = c.getImageData(x, 0, w, brain.canvas.height).data
            let n = 0
            for (let i = 0; i < d.length; i += 4) {
              if (d[i] === 255 && d[i + 1] === 0 && d[i + 2] === 255) n++
            }
            counts[type] = n
          }
          return counts
        }
        const draw = (opts) => {
          parcels.setOutline(opts)
          brain.refresh()
          return count()
        }
        const thin = draw({ outlineHighlight: { label: 'crosshair', color: '#ff00ff', width: 2 } })
        const thick = draw({ outlineHighlight: { label: 'crosshair', color: '#ff00ff', width: 5 } })
        const none = draw({ outlineHighlight: false })
        const label = parcels.pick(brain)
        parcels.setOutline({ outline: { color: '#000' } })
        const all = ['X', 'Y', 'Z'].map((type) => parcels.outlineSegments(brain, type).length)
        const one = ['X', 'Y', 'Z'].map((type) => parcels.outlineSegments(brain, type, label).length)
        const t0 = performance.now()
        brain.refresh()
        const ms = performance.now() - t0
        // back to the outlines of the page
        draw({ outline: false, outlineHighlight: { label: 'crosshair', color: '#ffffff', width: 2 } })
        return { thin, thick, none, all, one, ms }
      })
      for (const type of ['X', 'Y', 'Z']) {
        expect(result.thin[type]).toBeGreaterThan(0)
        expect(result.thick[type]).toBeGreaterThan(result.thin[type])
        expect(result.none[type]).toBe(0)
      }
      result.all.forEach((n, k) => expect(n).toBeGreaterThan(result.one[k]))
      console.log('refresh with all parcel borders: ' + result.ms.toFixed(1) + ' ms')
    })

    it('names the picked parcel from the list of names', async () => {
      const result = await frame().evaluate(() => {
        window.showFrame(7)
        const label = window.parcels.pick(window.brain)
        return {
          name: window.parcels.name(label),
          readout: document.getElementById('readout').textContent,
          background: window.parcels.name(0)
        }
      })
      expect(result.name).toMatch(/^BASC parcel \d+$/)
      expect(result.readout.startsWith(result.name + ',')).toBe(true)
      expect(result.background).toBe('')
    })

    it('defaults to "parcel {label}" without a name', async () => {
      const names = await frame().evaluate(() => {
        const build = (names) => brainspriteParcels({ // eslint-disable-line no-undef
          labels: document.getElementById('labels'),
          colorMap: window.brain.colorMap.img,
          min: 0,
          max: 1,
          names
        })
        const none = build(undefined)
        const partial = build(['first', null, ''])
        return [none.name(1), none.name(300), partial.name(1), partial.name(2), partial.name(3), partial.name(4)]
      })
      expect(names).toEqual(['parcel 1', 'parcel 300', 'first', 'parcel 2', 'parcel 3', 'parcel 4'])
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

    it('plots the time series of the picked parcel', async () => {
      const result = await frame().evaluate(() => {
        window.showFrame(2)
        const label = window.parcels.pick(window.brain)
        return {
          label,
          plotted: window.timeseries.label,
          values: window.timeseries.values,
          expected: window.frames.map((f) => f[label - 1])
        }
      })
      expect(result.plotted).toBe(result.label)
      expect(result.values).toEqual(result.expected)
    })

    it('marks each sampled time point (TR) on the plot', async () => {
      const result = await frame().evaluate(() => {
        window.showFrame(2)
        return {
          markers: window.timeseries.markers,
          valid: window.timeseries.values.filter((v) => !isNaN(v)).length
        }
      })
      expect(result.valid).toBeGreaterThan(0)
      expect(result.markers).toBe(result.valid)
    })

    it('updates the plot when the crosshair moves', async () => {
      const result = await frame().evaluate(() => {
        const before = window.timeseries.label
        for (let y = 0; y < window.brain.nbSlice.Y && window.timeseries.label === before; y++) {
          window.brain.numSlice.Y = y
          window.brain.onclick()
        }
        const label = window.parcels.pick(window.brain)
        return {
          before,
          label,
          plotted: window.timeseries.label,
          values: window.timeseries.values,
          expected: label === 0 ? [] : window.frames.map((f) => f[label - 1])
        }
      })
      expect(result.label).not.toBe(result.before)
      expect(result.plotted).toBe(result.label)
      expect(result.values).toEqual(result.expected)
    })

    it('labels the time axis in TR and in seconds', async () => {
      const result = await frame().evaluate(() => {
        window.showFrame(2)
        return {
          ticks: window.timeseries.ticks,
          time: window.timeseries.time,
          besideSlider: document.getElementById('time').textContent,
          n: window.frames.length
        }
      })
      expect(result.ticks.length).toBeGreaterThan(1)
      expect(result.ticks.length).toBeLessThanOrEqual(11)
      expect(result.ticks[0]).toEqual({ tr: 0, seconds: '0' })
      result.ticks.forEach(({ tr, seconds }) => {
        expect(tr).toBeLessThan(result.n)
        expect(Number(seconds)).toBeCloseTo(tr * 1.49, 2)
      })
      // padded to the width of the last time point, 19 TR (28.31 s)
      expect(result.time).toBe('TR  2.00  (2.98 s)')
      // with a plot, the time is not repeated next to the slider
      expect(result.besideSlider).toBe('')
    })

    it('keeps the time and the readout at a fixed width', async () => {
      const widths = await frame().evaluate(() => {
        const time = new Set()
        const readout = new Set()
        const labels = new Set()
        const record = () => {
          labels.add(window.parcels.pick(window.brain))
          time.add(window.timeseries.time.length)
          readout.add(document.getElementById('readout').textContent.length)
        }
        // the time changes: repaint a few frames
        for (const t of [0, 0.35, 7.5, window.frames.length - 1]) {
          window.showFrame(t)
          record()
        }
        // the parcel changes: move the crosshair, without repainting
        for (let y = 0; y < window.brain.nbSlice.Y; y += 3) {
          window.brain.numSlice.Y = y
          window.brain.onclick()
          record()
        }
        return { time: [...time], readout: [...readout], labels: labels.size }
      })
      expect(widths.labels).toBeGreaterThan(2) // background, and several parcels
      expect(widths.time).toHaveLength(1)
      expect(widths.readout).toHaveLength(1)
    })

    it('draws something in the plot canvas', async () => {
      const painted = await frame().evaluate(() => {
        const c = document.getElementById('timeseries')
        const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
        return d.some((v, i) => i % 4 === 3 && v > 0)
      })
      expect(painted).toBe(true)
    })

    it('repaints quickly', async () => {
      const ms = await frame().evaluate(() => {
        const t0 = performance.now()
        const n = 20
        // with the borders of all parcels, on top of the outline of the picked parcel
        window.parcels.setOutline({ outline: { color: '#000' } })
        for (let i = 0; i < n; i++) {
          window.parcels.paint(window.frames[i % window.frames.length])
          window.brain.refresh()
        }
        const ms = (performance.now() - t0) / n
        window.parcels.setOutline({ outline: false })
        return ms
      })
      console.log('paint + refresh: ' + ms.toFixed(1) + ' ms')
      expect(ms).toBeLessThan(100)
    })
  }
)
