const template = require('./template.js')

const file = 'plot_stat_map_axial.html'
template.fullTest(file,
  // clip to the iframe (offset by the default 8px body margin)
  { x: 8, y: 8, width: 784, height: 1020 }
)
