'use strict'

const fs = require('node:fs/promises')
const path = require('node:path')
const os = require('node:os')
const { promisify } = require('node:util')
const { execFile, spawn } = require('node:child_process')

const runFile = promisify(execFile)
const MAX_DARWIN_URL_LENGTH = 8000
const MAX_WINDOWS_URL_LENGTH = 2081
const WORKSPACE_POLL_ATTEMPTS = 10
const WORKSPACE_POLL_INTERVAL_MS = 250
const SESSION_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,254}[A-Za-z0-9])?$/

const QODER_APP_SPECS = Object.freeze({
  qoder_app: Object.freeze({
    appId: 'com.qoder.app',
    productId: 'qoder',
    scheme: 'qoder',
    dataDirectoryName: 'com.qoder.app.stable',
    darwinApps: Object.freeze(['Qoder.app']),
    win32Dirs: Object.freeze(['Qoder\\Qoder Launcher', 'Qoder']),
    win32Exes: Object.freeze(['Qoder Launcher.exe', 'Qoder.exe']),
  }),
  qoder_cn_app: Object.freeze({
    appId: 'com.qodercn.app',
    productId: 'qoder-cn',
    scheme: 'qoder-cn',
    dataDirectoryName: 'com.qodercn.app.stable',
    darwinApps: Object.freeze(['Qoder CN.app']),
    win32Dirs: Object.freeze(['Qoder CN\\Qoder CN Launcher', 'Qoder CN']),
    win32Exes: Object.freeze(['Qoder CN Launcher.exe', 'Qoder CN.exe']),
  }),
})

function getQoderAppSpec(tool) {
  const spec = QODER_APP_SPECS[tool]
  if (!spec) throw new Error('invalid_payload')
  return spec
}

function validateQoderAppPayload(payload) {
  if (!payload || !QODER_APP_SPECS[payload.tool] || typeof payload.directoryPath !== 'string'
      || !path.isAbsolute(payload.directoryPath) || payload.directoryPath.includes('\0')
      || typeof payload.prompt !== 'string' || !payload.prompt.trim() || payload.prompt.length > 65536
      || payload.prompt.includes('\0')
      || (payload.threadId !== undefined && !SESSION_PATTERN.test(payload.threadId))) {
    throw new Error('invalid_payload')
  }
  if (Object.keys(payload).some(key => !['tool', 'directoryPath', 'prompt', 'threadId'].includes(key))) {
    throw new Error('invalid_payload')
  }
}

function maxUrlLengthForPlatform(platform = process.platform) {
  return platform === 'win32' ? MAX_WINDOWS_URL_LENGTH : MAX_DARWIN_URL_LENGTH
}

function buildQoderAppWorkspaceCreateURL(tool, directoryPath, platform = process.platform) {
  const spec = getQoderAppSpec(tool)
  const url = new URL(`${spec.scheme}://workspace/create`)
  url.searchParams.set('path', directoryPath)
  if (url.toString().length > maxUrlLengthForPlatform(platform)) throw new Error('openFailed')
  return url.toString()
}

function buildQoderAppChatCreateURL(tool, workspaceId, prompt, platform = process.platform) {
  const spec = getQoderAppSpec(tool)
  const url = new URL(`${spec.scheme}://chat/create`)
  url.searchParams.set('workspaceId', workspaceId)
  url.searchParams.set('text', prompt)
  if (url.toString().length > maxUrlLengthForPlatform(platform)) throw new Error('prompt_too_long')
  return url.toString()
}

function buildQoderAppChatOpenURL(tool, sessionId, platform = process.platform) {
  const spec = getQoderAppSpec(tool)
  const url = new URL(`${spec.scheme}://chat/open`)
  url.searchParams.set('sessionId', sessionId)
  if (url.toString().length > maxUrlLengthForPlatform(platform)) throw new Error('openFailed')
  return url.toString()
}

function qoderProductPaths(candidate, platform = process.platform) {
  if (platform === 'darwin') {
    return [
      path.join(candidate, 'Contents', 'Resources', 'product.json'),
      path.join(candidate, 'Contents', 'Resources', 'app', 'product.json'),
    ]
  }
  const dir = path.dirname(candidate)
  return [
    path.join(dir, 'resources', 'product.json'),
    path.join(path.dirname(dir), 'resources', 'product.json'),
    path.join(dir, 'resources', 'app', 'product.json'),
  ]
}

async function isQoderApp(candidate, tool, platform = process.platform) {
  const spec = QODER_APP_SPECS[tool]
  if (!spec || !candidate) return false
  try {
    const info = await fs.stat(candidate)
    if (platform === 'darwin' ? !info.isDirectory() : !info.isFile()) return false
  } catch {
    return false
  }
  for (const productPath of qoderProductPaths(candidate, platform)) {
    try {
      const product = JSON.parse(await fs.readFile(productPath, 'utf8'))
      if (product.appId === spec.appId
          && product.productId === spec.productId
          && product.protocolScheme === spec.scheme) {
        return true
      }
    } catch { /* 尝试其他候选 product.json 位置 */ }
  }
  return false
}

/** @param {string} tool @param {NodeJS.Platform} [platform] @param {string} [protocolPath] @param {(file: string, args: string[], options: object) => Promise<{stdout: string | Buffer}>} [run] @param {string} [home] @param {NodeJS.ProcessEnv} [env] */
async function findQoderApp(tool, platform = process.platform, protocolPath = '', run = runFile, home = os.homedir(), env = process.env) {
  const spec = getQoderAppSpec(tool)
  const candidates = []
  if (platform === 'darwin') {
    for (const appName of spec.darwinApps) {
      candidates.push(path.join('/Applications', appName), path.join(home, 'Applications', appName))
    }
  } else if (platform === 'win32') {
    const localAppData = env.LOCALAPPDATA || path.join(home, 'AppData', 'Local')
    const roots = [path.join(localAppData, 'Programs'), localAppData, env.ProgramFiles, env['ProgramFiles(x86)']]
    for (const root of roots) {
      if (!root || !path.isAbsolute(root)) continue
      for (const dir of spec.win32Dirs) {
        for (const executable of spec.win32Exes) {
          candidates.push(path.join(root, dir, executable))
        }
      }
    }
  }
  if (protocolPath && path.isAbsolute(protocolPath)) candidates.unshift(protocolPath)
  for (const candidate of [...new Set(candidates)]) {
    if (await isQoderApp(candidate, tool, platform)) return candidate
  }
  if (platform === 'darwin') {
    try {
      const result = await run('/usr/bin/mdfind', [`kMDItemCFBundleIdentifier == "${spec.appId}"`], { timeout: 3000, maxBuffer: 64 * 1024 })
      for (const candidate of String(result.stdout).split('\n').filter(value => path.isAbsolute(value))) {
        if (await isQoderApp(candidate, tool, platform)) return candidate
      }
    } catch { /* 固定安装目录仍可用 */ }
  }
  throw new Error('not_installed')
}

function resolveQoderDatabasePath(tool, platform = process.platform, home = os.homedir(), env = process.env) {
  const spec = getQoderAppSpec(tool)
  if (platform === 'darwin') {
    return path.join(home, 'Library', 'Application Support', spec.dataDirectoryName, 'main.sqlite')
  }
  if (platform === 'win32') {
    return path.join(env.APPDATA || path.join(home, 'AppData', 'Roaming'), spec.dataDirectoryName, 'main.sqlite')
  }
  return path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), spec.dataDirectoryName, 'main.sqlite')
}

function normalizeComparablePath(targetPath, platform = process.platform) {
  const resolved = platform === 'win32' ? path.win32.normalize(targetPath) : path.posix.normalize(targetPath)
  return platform === 'win32' ? resolved.toLowerCase() : resolved
}

function findQoderWorkspaceId(tool, directory, { platform = process.platform, home = os.homedir(), env = process.env, dbPath = '' } = {}) {
  const sqlitePath = dbPath || resolveQoderDatabasePath(tool, platform, home, env)
  const expected = normalizeComparablePath(directory, platform)
  let DatabaseSync
  try {
    ({ DatabaseSync } = require('node:sqlite'))
  } catch {
    return null
  }
  if (!DatabaseSync) return null
  let db
  try {
    db = new DatabaseSync(sqlitePath, { readOnly: true })
    const rows = db.prepare(
      'SELECT workspace_id, root_paths_json FROM workspaces WHERE (deleted_at IS NULL OR deleted_at = 0) AND (archived IS NULL OR archived = 0) ORDER BY updated_at DESC'
    ).all()
    let fallbackMatch = null
    for (const row of rows) {
      if (!row || typeof row.workspace_id !== 'string' || typeof row.root_paths_json !== 'string') continue
      let roots
      try { roots = JSON.parse(row.root_paths_json) } catch { continue }
      if (!Array.isArray(roots)) continue
      const matched = roots.some(item => typeof item === 'string' && normalizeComparablePath(item, platform) === expected)
      if (!matched) continue
      if (roots.length === 1) return row.workspace_id
      if (!fallbackMatch) fallbackMatch = row.workspace_id
    }
    return fallbackMatch
  } catch {
    return null
  } finally {
    try { db?.close() } catch { /* ignore */ }
  }
}

function sleepAbortable(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(new Error('cancelled')); return }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve(undefined)
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(new Error('cancelled'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

async function launchQoderAppURL(appPath, targetURL, platform, run, spawnProcess, signal, trace) {
  if (signal?.aborted) throw new Error('cancelled')
  if (platform === 'darwin') {
    const options = { timeout: 10000, maxBuffer: 64 * 1024, signal }
    await run('/usr/bin/open', ['-a', appPath, targetURL], options)
    return
  }
  await new Promise((resolve, reject) => {
    const parsed = new URL(targetURL)
    trace('launch.requested', { appPath, route: `${parsed.protocol}//${parsed.host}${parsed.pathname}`, detached: true, shell: false })
    const child = spawnProcess(appPath, [targetURL], { detached: true, stdio: 'ignore', shell: false })
    const timer = setTimeout(() => finish(new Error('launch_timeout')), 10000)
    const cancelled = () => finish(new Error('cancelled'))
    let settled = false
    function finish(error = undefined) {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', cancelled)
      if (error) trace('launch.failed', { code: error.code, reason: ['launch_timeout', 'cancelled'].includes(error.message) ? error.message : 'process_error' })
      error ? reject(error) : resolve(undefined)
    }
    signal?.addEventListener('abort', cancelled, { once: true })
    child.once('error', finish)
    child.once('spawn', () => {
      trace('process.spawned', { pid: child.pid })
      child.unref()
      finish()
    })
  })
}

async function waitForQoderWorkspaceId(tool, directory, lookupOpts, signal) {
  let workspaceId = findQoderWorkspaceId(tool, directory, lookupOpts)
  if (workspaceId) return workspaceId
  for (let i = 0; i < WORKSPACE_POLL_ATTEMPTS; i++) {
    await sleepAbortable(WORKSPACE_POLL_INTERVAL_MS, signal)
    workspaceId = findQoderWorkspaceId(tool, directory, lookupOpts)
    if (workspaceId) return workspaceId
  }
  return null
}

/** @param {{tool: string, directoryPath: string, prompt: string, threadId?: string}} payload @param {string} appPath @param {NodeJS.Platform} [platform] @param {(file: string, args: string[], options: object) => Promise<unknown>} [run] @param {typeof spawn} [spawnProcess] @param {AbortSignal} [signal] @param {(event: string, details?: object) => void} [trace] @param {string} [home] @param {NodeJS.ProcessEnv} [env] */
async function openQoderApp(payload, appPath, platform = process.platform, run = runFile, spawnProcess = spawn, signal = undefined, trace = () => {}, home = os.homedir(), env = process.env) {
  validateQoderAppPayload(payload)
  if (!await isQoderApp(appPath, payload.tool, platform)) throw new Error('not_installed')
  const directory = await fs.realpath(payload.directoryPath)
  if (!(await fs.stat(directory)).isDirectory()) throw new Error('invalid_directory')
  if (signal?.aborted) throw new Error('cancelled')

  if (payload.threadId) {
    const openURL = buildQoderAppChatOpenURL(payload.tool, payload.threadId, platform)
    trace('delivery.selected', { tool: payload.tool, promptDelivery: 'none', route: 'chat/open', directory })
    await launchQoderAppURL(appPath, openURL, platform, run, spawnProcess, signal, trace)
    return {
      opened: true,
      sessionLocated: true,
      promptDelivery: 'none',
      promptCopied: false,
      requiresManualStart: false,
      requiresManualSessionSelection: false,
    }
  }

  const lookupOpts = { platform, home, env }
  let workspaceId = findQoderWorkspaceId(payload.tool, directory, lookupOpts)
  if (!workspaceId) {
    const createWorkspaceURL = buildQoderAppWorkspaceCreateURL(payload.tool, directory, platform)
    trace('workspace.creating', { tool: payload.tool, directory })
    await launchQoderAppURL(appPath, createWorkspaceURL, platform, run, spawnProcess, signal, trace)
    workspaceId = await waitForQoderWorkspaceId(payload.tool, directory, lookupOpts, signal)
  }

  let promptDelivery = workspaceId ? 'deeplink' : 'clipboard'
  if (workspaceId) {
    let chatURL = ''
    try {
      chatURL = buildQoderAppChatCreateURL(payload.tool, workspaceId, payload.prompt, platform)
    } catch (error) {
      if (error.message !== 'prompt_too_long') throw error
      promptDelivery = 'clipboard'
    }
    if (chatURL) {
      trace('delivery.selected', { tool: payload.tool, promptDelivery: 'deeplink', workspaceId })
      try {
        await launchQoderAppURL(appPath, chatURL, platform, run, spawnProcess, signal, trace)
      } catch (error) {
        if (signal?.aborted || error.message === 'cancelled') throw error
        promptDelivery = 'clipboard'
      }
    }
  } else {
    trace('delivery.selected', { tool: payload.tool, promptDelivery: 'clipboard', reason: 'workspace_unavailable' })
  }

  return {
    opened: true,
    sessionLocated: false,
    promptDelivery,
    promptCopied: false,
    requiresManualStart: true,
    requiresManualSessionSelection: false,
  }
}

module.exports = {
  QODER_APP_SPECS,
  validateQoderAppPayload,
  buildQoderAppWorkspaceCreateURL,
  buildQoderAppChatCreateURL,
  buildQoderAppChatOpenURL,
  findQoderApp,
  isQoderApp,
  findQoderWorkspaceId,
  resolveQoderDatabasePath,
  openQoderApp,
}
