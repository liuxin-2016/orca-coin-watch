import { lstat, readFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const PLUGIN_KEY = 'liuxin-2016.coin-watch'

/** 只在 Orca 正式安装的 Coin Watch 内读取该插件自己的旧面板文件，开发目录和分叉安装不能读取它。 */
export async function readLegacyPanelFile(profile = process.env.ORCA_USER_DATA_PATH, moduleUrl = import.meta.url) {
  const modulePath = fileURLToPath(moduleUrl)
  // 早期 SDK 不传配置目录；仍只接受 Orca 按插件 ID 和内容哈希安装的路径。
  const root = profile ?? resolve(dirname(modulePath), '../../../..')
  if (!isAbsolute(root)) return null
  const installed = relative(join(root, 'plugins', PLUGIN_KEY), modulePath).split(sep)
  if (installed.length !== 3 || !/^[a-f0-9]{64}$/.test(installed[0]) || installed[1] !== 'src' || installed[2] !== 'legacy-panel-file.mjs') {
    return null
  }

  // Orca 原生面板把插件作用域原子放在此文件；新版通过 storage:own 写入另一个文件。
  const path = join(root, 'plugins-data', PLUGIN_KEY, 'panel-state.json')
  let info
  try {
    info = await lstat(path)
  } catch (error) {
    if (error?.code === 'ENOENT') return null
    throw error
  }
  if (!info.isFile() || info.size > 1024 * 1024) throw new Error('Cannot read the legacy Coin Watch panel state.')
  return JSON.parse(await readFile(path, 'utf8'))
}
