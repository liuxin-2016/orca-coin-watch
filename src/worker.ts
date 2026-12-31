import type { OrcaWorkerApi } from 'orca/worker'
import { readLegacyPanelFile } from './legacy-panel-file.mjs'
import { createMarket } from './market'
import { loadPanelState, type PanelState } from './panel-state'
import type {} from './protocol'

/** 在 worker 处理行情和只读旧状态迁移，HTML 面板继续留在 Orca 沙箱内。 */
export default function activate(orca: OrcaWorkerApi): void {
  const market = createMarket()
  let loading: Promise<PanelState> | undefined
  orca.panels.handle('state.load', /** 合并同一 worker 的初始化请求，避免多次复制旧快照。 */ () => {
    loading ??= loadPanelState(orca.storage, readLegacyPanelFile).finally(/** 允许下次打开重试或读取新的存储值。 */ () => { loading = undefined })
    return loading
  })
  orca.panels.handle('market.read', /** 从桥接请求中读取自选代码，由客户端校验。 */ (input) => market.read(input?.symbols))
}
