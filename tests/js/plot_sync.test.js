/* global __BROWSER__ */
const template = require('./template.js')

const file = 'plot_sync.html'
template.fullTest(file,
  // clip to the iframe (offset by the default 8px body margin)
  { x: 8, y: 8, width: 620, height: 576 }
)

describe('synced viewers', () => {
  let page, frame

  beforeAll(async () => {
    page = await __BROWSER__.newPage()
    await page.goto('http://localhost:8080/' + file)
    const iframe = await page.waitForSelector('iframe')
    frame = await iframe.contentFrame()
    await frame.waitForFunction(() => window.brainAnat && window.brainStat)
  }, 5000)

  afterAll(async () => {
    await page.close()
  })

  // click on a viewer, and return the slices of both viewers
  const clickViewer = async (selector, offset) => {
    const canvas = await frame.$(selector)
    await canvas.click({ offset })
    return frame.evaluate(() => ({
      anat: { ...window.brainAnat.numSlice },
      stat: { ...window.brainStat.numSlice }
    }))
  }

  it('anatomy viewer moves the activation viewer', async () => {
    const before = await frame.evaluate(() => ({ ...window.brainStat.numSlice }))
    const { anat, stat } = await clickViewer('#viewer_anat', { x: 100, y: 100 })
    expect(stat).toEqual(anat)
    expect(stat).not.toEqual(before)
  })

  it('activation viewer moves the anatomy viewer', async () => {
    const before = await frame.evaluate(() => ({ ...window.brainAnat.numSlice }))
    const { anat, stat } = await clickViewer('#viewer_stat', { x: 500, y: 150 })
    expect(anat).toEqual(stat)
    expect(anat).not.toEqual(before)
  })
})
