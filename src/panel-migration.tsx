import { atom, read, set, storage, Text } from 'orca'
import { alerts, prices, watch } from './legacy-state'
import { copyLegacyState } from './panel-state'

const status = atom('Copying the existing Coin Watch data…')

/** 在同一插件和面板 ID 下读取旧快照；迁移时禁止刷新行情或写入旧原子。 */
async function migrate(): Promise<void> {
  try {
    const copied = await copyLegacyState(storage, {
      watchlist: read(watch), 'price-alerts': read(alerts), 'last-prices': read(prices)
    })
    set(status, copied ? 'Coin Watch data copied and verified.' : 'Coin Watch data has already been copied.')
  } catch (error) {
    set(status, `Coin Watch data copy failed: ${error instanceof Error ? error.message : String(error)}`)
  }
}

/** 在原生面板完成持久化读取后启动异步迁移，遵守同步 setup 接口。 */
export function setup(): void {
  void migrate()
}

/** 显示迁移回执；此临时入口不提供会修改旧数据的操作。 */
export default function MigrationPanel() {
  return <Text>{read(status)}</Text>
}
