import apiClient from '@/api/client'

export interface ModelThinking {
  status: 'supported' | 'unsupported' | 'unknown'
  kind?: 'effort' | 'variant' | 'cli' | 'toggle'
  parameter?: string
  levels?: { value: string; description?: string }[]
  default_level?: string
  source: string
  state: 'fresh' | 'stale' | 'unknown'
  updated_at?: string
}

export type CLIModelReadReason = 'login_required' | 'read_failed' | 'unsupported_version' | 'no_available_models'

export interface CLIModelsResponse {
  models: string[]
  model_options?: { id: string; aliases?: string[]; thinking: ModelThinking; context_window?: { options: number[]; default_tokens?: number } }[]
  catalog_meta?: { reason?: CLIModelReadReason; state: 'fresh' | 'stale' | 'unknown'; cli_version?: string; updated_at?: string }
}

export function getCLIModelCatalog(cliType: string, options: { modelName?: string; taskUuid?: string; channelType?: string; signal?: AbortSignal } = {}) {
  return apiClient.get<CLIModelsResponse>('/tasks/cli-models', {
    cli_type: cliType,
    model_name: options.modelName,
    task_uuid: options.taskUuid,
    channel_type: options.channelType,
    refresh: true,
  }, options.signal)
}
