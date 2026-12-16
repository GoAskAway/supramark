// Executed by the Hermes CLI after Metro bundles this fixture for Android.
import { createReactNativeDiagramEngine } from './src/rn';

const code = JSON.stringify({
  xAxis: { type: 'category', data: ['Mon', 'Tue', 'Wed'] },
  yAxis: { type: 'value' },
  series: [{ type: 'line', data: [150, 230, 224] }],
});

createReactNativeDiagramEngine()
  .render({ engine: 'echarts', code })
  .then(result => globalThis.print(result.payload))
  .catch(error => globalThis.print(String(error)));
