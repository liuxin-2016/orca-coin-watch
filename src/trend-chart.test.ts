import { assert, test } from 'orca/testing'
import { trendPoints } from './trend-chart'

test('scales rising, falling and flat price trends', /** 核对上涨、下跌及平盘样本在画布坐标中的方向和位置。 */ () => {
  assert.deepEqual(trendPoints([10, 15, 20]), [{ x: 0, y: 1 }, { x: 0.5, y: 0.5 }, { x: 1, y: 0 }])
  assert.deepEqual(trendPoints([20, 10]), [{ x: 0, y: 0 }, { x: 1, y: 1 }])
  assert.deepEqual(trendPoints([0.001, 0.001]), [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }])
})

test('leaves gaps and rejects an insufficient trend', /** 确保缺失点不补零、前后采样不挤压，没有两个有效样本时显示空态。 */ () => {
  assert.deepEqual(trendPoints([10, null, 0, NaN, Infinity, 20]), [{ x: 0, y: 1 }, null, null, null, null, { x: 1, y: 0 }])
  assert.equal(trendPoints([]), null)
  assert.equal(trendPoints(null), null)
  assert.equal(trendPoints(undefined), null)
  assert.equal(trendPoints([undefined, -1, 10, '15']), null)
})
