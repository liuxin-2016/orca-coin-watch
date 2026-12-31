import type { OrcaWorkerApi } from 'orca/worker'
import { createMarket } from './market'
import type {} from './protocol'

/** 暴露唯一的行情读取方法；联网在 worker 内执行，面板留在 Orca 沙箱内。 */
export default function activate(orca: OrcaWorkerApi): void {
  const market = createMarket()
  orca.panels.handle('market.read', /** 从桥接请求中读取自选代码，由客户端校验。 */ (input) => market.read(input?.symbols))
}
