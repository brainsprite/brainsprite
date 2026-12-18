/* global __BROWSER__ */
const template = require('./template.js')

const file = 'plot_sync.html'
template.fullTest(file,
  // clip to the iframe (offset by the default 8px body margin)
  { x: 8, y: 8, width: 620, height: 510 }
)

describe('synced viewers', () => {
  let page, frame

  beforeAll(async () => {
    page = await __BROWSER__.newPage()
    await page.goto('http://localhost:8080/' + file)
    const iframe = await page.waitForSelector('iframe')
    frame = await iframe.contentFrame()
    await frame.waitForFunction(() => window.brainGm && window.brainStat)
  }, 5000)

  afterAll(async () => {
    await page.close()
  })

  // click on a viewer, and return the slices of both viewers
  const clickViewer = async (selector, offset) => {
    const canvas = await frame.$(selector)
    await canvas.click({ offset })
    return frame.evaluate(() => ({
      gm: { ...window.brainGm.numSlice },
      stat: { ...window.brainStat.numSlice }
    }))
  }

  it('gray matter viewer moves the activation viewer', async () => {
    const before = await frame.evaluate(() => ({ ...window.brainStat.numSlice }))
    const { gm, stat } = await clickViewer('#viewer_gm', { x: 100, y: 100 })
    expect(stat).toEqual(gm)
    expect(stat).not.toEqual(before)
  })

  it('activation viewer moves the gray matter viewer', async () => {
    const before = await frame.evaluate(() => ({ ...window.brainGm.numSlice }))
    const { gm, stat } = await clickViewer('#viewer_stat', { x: 500, y: 150 })
    expect(gm).toEqual(stat)
    expect(gm).not.toEqual(before)
  })

  it('each viewer can be found from its canvas', async () => {
    const found = await frame.evaluate(() =>
      document.getElementById('viewer_gm').brainsprite === window.brainGm &&
      document.getElementById('viewer_stat').brainsprite === window.brainStat)
    expect(found).toBe(true)
  })

  it('stops dragging when mouse is released outside the canvas', async () => {
    const box = await (await frame.$('#viewer_stat')).boundingBox()
    await page.mouse.move(box.x + 100, box.y + 100)
    await page.mouse.down()
    const start = await frame.evaluate(() => ({ ...window.brainStat.numSlice }))
    await page.mouse.move(box.x + 150, box.y + 120)
    const dragged = await frame.evaluate(() => ({ ...window.brainStat.numSlice }))
    expect(dragged).not.toEqual(start)

    await page.mouse.move(box.x + 150, box.y + box.height + 20)
    await page.mouse.up()
    const released = await frame.evaluate(() => ({ ...window.brainStat.numSlice }))

    await page.mouse.move(box.x + 60, box.y + 160)
    const hovered = await frame.evaluate(() => ({ ...window.brainStat.numSlice }))
    expect(hovered).toEqual(released)
  })
})
