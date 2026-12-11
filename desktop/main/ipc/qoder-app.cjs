'use strict'

const fs = require('node:fs/promises')
const { app, ipcMain, clipboard } = require('electron')
const channels = require('../../shared/channels.cjs')
const { isTrustedURL } = require('../security.cjs')
const { t } = require('../desktop-i18n.cjs')
const { QODER_APP_SPECS, validateQoderAppPayload, findQoderApp, openQoderApp } = require('../qoder-app.cjs')
const { prepareQoderHooks } = require('../qoder-hooks.cjs')
const { createQoderDiagnostics } = require('../qoder-diagnostics.cjs')

function registerQoderAppIPC(allowedOrigins, options = {}) {
  let opening = false
  const controller = new AbortController()
  ipcMain.handle(channels.OPEN_QODER_APP, async (event, payload) => {
    if (!event.senderFrame || !isTrustedURL(event.senderFrame.url, allowedOrigins)) {
      throw new Error('Untrusted Qoder App request')
    }
    if (controller.signal.aborted) throw new Error(t('error.qoderApp.openFailed'))
    if (opening) throw new Error(t('error.qoderApp.busy'))
    opening = true
    const trace = createQoderDiagnostics(app.getPath('userData'))
    let stage = 'validate'
    try {
      validateQoderAppPayload(payload)
      const spec = QODER_APP_SPECS[payload.tool]
      trace('request', {
        tool: payload.tool,
        platform: process.platform,
        arch: process.arch,
        version: app.getVersion?.(),
        electron: process.versions.electron,
        node: process.versions.node,
        packaged: app.isPackaged,
        promptLength: typeof payload?.prompt === 'string' ? payload.prompt.length : undefined,
        hasSession: Boolean(payload?.threadId),
      })
      stage = 'directory'
      const directory = await fs.realpath(payload.directoryPath)
      if (!(await fs.stat(directory)).isDirectory()) throw new Error('invalid_directory')
      stage = 'discovery'
      let protocolPath = ''
      if (process.platform !== 'darwin') {
        try {
          protocolPath = (await app.getApplicationInfoForProtocol(`${spec.scheme}://chat/create`)).path
        } catch (error) {
          trace('protocol.unavailable', { code: error.code })
        }
      }
      const appPath = await findQoderApp(payload.tool, process.platform, protocolPath)
      trace('app.selected', { tool: payload.tool, appPath })
      stage = 'backend'
      const backendPath = typeof options.backendPath === 'function' ? await options.backendPath(controller.signal) : ''
      if (controller.signal.aborted) throw new Error('cancelled')
      stage = 'hooks'
      const hooks = await prepareQoderHooks(directory, backendPath, process.platform, app.getPath('userData'))
      if (controller.signal.aborted) throw new Error('cancelled')
      stage = 'launch'
      const result = await openQoderApp(
        { ...payload, directoryPath: directory },
        appPath,
        process.platform,
        undefined,
        undefined,
        controller.signal,
        trace,
      )
      if (result.promptDelivery === 'clipboard') {
        try {
          clipboard.writeText(payload.prompt)
          result.promptCopied = true
        } catch {
          result.promptCopied = false
        }
      }
      if (controller.signal.aborted) throw new Error('cancelled')
      trace('request.completed', result)
      return { ...result, hooksUpdated: hooks.updated, requiresRestart: false }
    } catch (error) {
      const key = ['not_installed', 'backend_unavailable', 'configuration_conflict', 'configuration_modified', 'configuration_locked', 'prompt_too_long'].includes(error.message) ? error.message : 'openFailed'
      trace('request.failed', { stage, reason: key, code: error.code, name: error.name })
      throw new Error(t(`error.qoderApp.${key}`))
    } finally {
      opening = false
    }
  })
  return () => {
    controller.abort()
    ipcMain.removeHandler(channels.OPEN_QODER_APP)
  }
}

module.exports = { registerQoderAppIPC }
