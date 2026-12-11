<template>
  <a-dropdown
    v-model:open="isOpen"
    :trigger="['click']"
    placement="bottomLeft"
    :get-popup-container="getPopupContainer"
    overlay-class-name="execution-mode-dropdown"
    @open-change="handleOpenChange"
  >
    <slot :selected-mode="modelValue" :is-open="isOpen">
      <button
        type="button"
        class="exec-mode-default-trigger"
        :class="{ 'is-selected': !!modelValue }"
      >
        <BranchesOutlined />
        <span class="trigger-text">{{ displayLabel || t('workflows.task.newConversation.chooseExecutionMode') || '选择执行方式' }}</span>
      </button>
    </slot>

    <template #overlay>
      <div ref="overlayRef" class="exec-mode-overlay" @click.stop>
        <div
          class="exec-mode-panel scrollbar--subtle"
          role="menu"
        >
        <!-- 流水线 -->
        <div class="mode-section-heading">
          <PipelineFlowIcon class="section-icon" />
          <span>{{ t('workflows.task.common.pipeline') }}</span>
        </div>
        <div
          v-if="pipelineLoading"
          class="mode-loading"
        >
          <a-spin size="small" />
        </div>
        <div
          v-else-if="!pipelines.length"
          class="mode-empty"
        >
          {{ t('workflows.task.common.noPipeline') }}
        </div>
        <div
          v-else
          class="mode-items-list"
        >
          <button
            v-for="p in pipelines"
            :key="p.uuid"
            type="button"
            class="mode-item"
            :class="{ 'is-selected': modelValue?.mode === 'pipeline' && modelValue?.pipelineUuid === p.uuid }"
            @click="selectPipeline(p)"
          >
            <img
              v-if="p.avatar"
              :src="p.avatar"
              alt=""
              class="mode-item__avatar"
            />
            <span
              v-else
              class="mode-item__avatar-fallback"
            >{{ p.name.slice(0, 1) }}</span>
            <span class="mode-item__name">{{ p.name }}</span>
            <CheckOutlined
              v-if="modelValue?.mode === 'pipeline' && modelValue?.pipelineUuid === p.uuid"
              class="check-icon"
            />
          </button>
        </div>

        <!-- 专家团队 -->
        <div class="mode-section-heading">
          <TeamOutlined class="section-icon" />
          <span>{{ t('agents.expertTeam') }}</span>
        </div>
        <div
          v-if="expertLoading"
          class="mode-loading"
        >
          <a-spin size="small" />
        </div>
        <div
          v-else-if="!expertGroups.length"
          class="mode-empty"
        >
          {{ t('workflows.task.notifications.noConversations') }}
        </div>
        <div
          v-else
          class="mode-items-list"
        >
          <button
            v-for="eg in expertGroups"
            :key="eg.uuid"
            type="button"
            class="mode-item"
            :class="{ 'is-selected': modelValue?.mode === 'expert_group' && modelValue?.expertGroupUuid === eg.uuid }"
            :disabled="!eg.ready"
            @click="selectExpertGroup(eg)"
          >
            <img
              v-if="eg.avatar"
              :src="eg.avatar"
              alt=""
              class="mode-item__avatar"
            />
            <span
              v-else
              class="mode-item__avatar-fallback"
            >{{ eg.name.slice(0, 1) }}</span>
            <span class="mode-item__name">{{ eg.name }}</span>
            <CheckOutlined
              v-if="modelValue?.mode === 'expert_group' && modelValue?.expertGroupUuid === eg.uuid"
              class="check-icon"
            />
          </button>
        </div>

        <!-- Vibe Coding -->
        <div class="mode-section-heading">
          <img
            :src="vibeCodingLogo"
            alt=""
            class="section-logo"
          />
          <span>{{ t('workflows.task.create.vibeCodingMode') }}</span>
        </div>
        <div class="mode-items-list">
          <div
            v-for="tool in VIBE_CODING_TOOLS"
            :key="tool.id"
            class="mode-item"
            :class="{ 'is-selected': modelValue?.mode === 'vibe_coding' && modelValue?.executionTool === tool.id }"
            :title="vibeToolDisabledReason(tool.id)"
          >
            <button type="button" class="vibe-tool-button" :disabled="vibeToolDisabled(tool.id)" @click="selectVibeTool(tool.id)">
              <img :src="vibeToolLogo(tool.id)" alt="" class="mode-item__avatar" />
              <span class="mode-item__name">{{ t(vibeToolLabelKey(tool.id)) }}</span>
            </button>
            <VibeModelPicker
              v-if="supportsVibeModel(tool.id)"
              :tool="tool.id"
              :model-value="vibeModels[tool.id] || ''"
              :thinking-level="isQoderCLI(tool.id) && modelValue?.executionTool === tool.id ? modelValue.thinkingLevel : undefined"
              :context-window="isQoderCLI(tool.id) && modelValue?.executionTool === tool.id ? modelValue.contextWindow : undefined"
              :get-popup-container="getVibePopoverContainer"
              @apply-qoder="selectVibeTool(tool.id, $event.modelName, $event)"
              :selected="modelValue?.mode === 'vibe_coding' && modelValue.executionTool === tool.id"
              :disabled="vibeToolDisabled(tool.id)"
              @update:model-value="selectVibeTool(tool.id, $event)"
            />
            <CheckOutlined v-if="modelValue?.mode === 'vibe_coding' && modelValue.executionTool === tool.id" class="check-icon" />
          </div>
        </div>

        <!-- 直接执行 (CLI) -->
        <div class="mode-section-heading">
          <img
            :src="cliExecutionLogo"
            alt=""
            class="section-logo"
          />
          <span>{{ t('workflows.task.common.directExecution') }}</span>
        </div>
        <div class="direct-cli-form">
          <a-select
            v-model:value="selectedCliType"
            class="cli-select"
            :placeholder="t('workflows.task.assign.chooseCli')"
            :options="cliSelectOptions"
            :loading="cliLoading"
            size="small"
            @change="handleCliTypeChange"
          />
          <a-select
            v-model:value="selectedCliModel"
            @change="selectedThinkingLevel = ''"
            class="cli-select"
            :placeholder="selectedCliType ? t('workflows.task.assign.chooseModel') : t('workflows.task.assign.chooseCliFirst')"
            :options="modelSelectOptions"
            :loading="modelLoading"
            :disabled="!selectedCliType"
            size="small"
          />
          <div class="direct-cli-toolbar">
            <CliModelReadButton :cli-type="selectedCliType" />
            <CliThinkingSelect v-if="selectedCliType && selectedCliModel" v-model="selectedThinkingLevel" v-model:context-window="selectedContextWindow" :cli-type="selectedCliType" :model-name="selectedCliModel" />
          </div>
          <button
            type="button"
            class="cli-confirm-btn"
            :disabled="!selectedCliType || !selectedCliModel"
            @click="confirmCliSelection"
          >
            {{ t('common.actions.confirm') }}
          </button>
        </div>
        </div>
      </div>
    </template>
  </a-dropdown>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import VibeModelPicker from '@/components/VibeModelPicker.vue'
import CliModelReadButton from '@/components/CliModelReadButton.vue'
import CliThinkingSelect from '@/components/CliThinkingSelect.vue'
import { useCliThinkingSelection } from '@/composables/useCliThinkingSelection'
import { message } from 'ant-design-vue'
import { useVibeModelPreferences } from '@/composables/useVibeModelPreferences'
import {
  BranchesOutlined,
  TeamOutlined,
  CheckOutlined,
} from '@ant-design/icons-vue'
import PipelineFlowIcon from '@/components/task-progress/PipelineFlowIcon.vue'
import vibeCodingLogo from '@/assets/icons/vibe-coding-logo.svg'
import cliExecutionLogo from '@/assets/icons/task-composer-cli.svg'
import { usePipelineStore } from '@/stores/pipeline'
import { useExpertGroupStore } from '@/stores/expert-group'
import { DEFAULT_CLI_MODEL, formatContextWindow, isQoderCLI } from '@/utils/cliModelOptions'
import { useCliModelOptions } from '@/composables/useCliModelOptions'
import { isDesktopRuntime } from '@/composables/useDesktop'
import { ensureCodexSync, syncError } from '@/composables/useCodexSync'
import { loadVibeToolsCapability, type VibeToolsCapability } from '@/composables/useTaskVibeTool'
import {
  VIBE_CODING_TOOLS,
  supportsVibeModel,
  isVibeCodingTool,
  vibeToolLabelKey,
  vibeToolLogo,
  writeRecentVibeTool,
  type VibeCodingToolId,
} from '@/composables/useVibeCoding'
import { useCliNames } from '@/composables/useCliNames'
import type { Pipeline, ExpertGroup } from '@/types/pipeline'
import { useAppI18n } from '@/i18n'

export interface ExecutionModeSelection {
  mode: 'pipeline' | 'expert_group' | 'vibe_coding' | 'cli'
  pipelineUuid?: string
  expertGroupUuid?: string
  executionTool?: string
  modelName?: string
  thinkingLevel?: string
  contextWindow?: number
  displayName: string
  avatar?: string
}

interface Props {
  modelValue?: ExecutionModeSelection | null
  getPopupContainer?: (triggerNode: HTMLElement) => HTMLElement
}

const props = withDefaults(defineProps<Props>(), {
  modelValue: null,
  getPopupContainer: undefined,
})

const emit = defineEmits<{
  (e: 'update:modelValue', value: ExecutionModeSelection): void
  (e: 'select', value: ExecutionModeSelection): void
}>()

const { t } = useAppI18n()
const { cliDisplayName, ensureLoaded: ensureCliNamesLoaded } = useCliNames()

const pipelineStore = usePipelineStore()
const expertGroupStore = useExpertGroupStore()
const selectedCliType = ref('')
const {
  cliOptions,
  modelChoices,
  modelLabel,
  cliLoading,
  modelLoading,
  loadCliOptions,
} = useCliModelOptions(selectedCliType)

const isOpen = ref(false)
const overlayRef = ref<HTMLElement | null>(null)
function getVibePopoverContainer() {
  return overlayRef.value || document.body
}
const { vibeModels, resetVibeModels, setVibeModel, selectedVibeModel } = useVibeModelPreferences()
let vibeSelectionRequest = 0
onBeforeUnmount(() => { vibeSelectionRequest++ })
watch(isOpen, open => {
  vibeSelectionRequest++
  if (open) resetVibeModels(props.modelValue?.mode === 'vibe_coding' ? props.modelValue.executionTool || '' : '', props.modelValue?.modelName || '')
})
const codexCapability = ref<VibeToolsCapability>({ available: true })

const selectedCliModel = ref('')
const selectedThinkingLevel = ref('')
const selectedContextWindow = ref(0)
const { resetThinkingDrafts } = useCliThinkingSelection(() => selectedCliType.value, () => selectedCliModel.value, selectedThinkingLevel, selectedContextWindow)

const pipelines = computed(() => pipelineStore.pipelines)
const pipelineLoading = computed(() => pipelineStore.loading)
const expertGroups = computed(() => expertGroupStore.items)
const expertLoading = computed(() => expertGroupStore.loading)

const cliSelectOptions = computed(() =>
  cliOptions.value.map((item) => ({
    label: `${cliDisplayName(item.type)}${item.installed ? '' : ` (${t('workflows.task.assign.notInstalled')})`}`,
    value: item.type,
    disabled: !item.installed,
  })),
)

const modelSelectOptions = computed(() =>
  modelChoices(selectedCliModel.value),
)

const displayLabel = computed(() => {
  if (!props.modelValue) return ''
  return props.modelValue.displayName
})

watch(
  () => props.modelValue,
  (val) => {
    if (val?.mode === 'cli') {
      if (val.executionTool) selectedCliType.value = val.executionTool
      if (val.modelName) selectedCliModel.value = val.modelName
      selectedThinkingLevel.value = val.thinkingLevel || ''
      selectedContextWindow.value = val.contextWindow || 0
      resetThinkingDrafts()
    }
  },
  { immediate: true },
)

function selectPipeline(p: Pipeline) {
  const selection: ExecutionModeSelection = {
    mode: 'pipeline',
    pipelineUuid: p.uuid,
    displayName: `${t('workflows.task.common.pipeline')} · ${p.name}`,
    avatar: p.avatar,
  }
  emit('update:modelValue', selection)
  emit('select', selection)
  isOpen.value = false
}

function selectExpertGroup(eg: ExpertGroup) {
  const selection: ExecutionModeSelection = {
    mode: 'expert_group',
    expertGroupUuid: eg.uuid,
    displayName: `${t('agents.expertTeam')} · ${eg.name}`,
    avatar: eg.avatar,
  }
  emit('update:modelValue', selection)
  emit('select', selection)
  isOpen.value = false
}

function vibeCapability(tool: string) {
  return codexCapability.value.tools?.[tool]
}

function vibeToolDisabled(tool: string) {
  if (!isVibeCodingTool(tool)) return true
  const capability = vibeCapability(tool)
  if (!capability) return tool !== 'codex' || !codexCapability.value.available
  if (!capability.available) return true
  return tool !== 'codex' && capability.installed === false
}

function vibeToolDisabledReason(tool: string) {
  if (!vibeToolDisabled(tool)) return ''
  return vibeCapability(tool)?.message || codexCapability.value.message || t('workflows.task.codex.capabilityUnavailable')
}

async function selectVibeTool(tool: VibeCodingToolId, model?: string, parameters?: { thinkingLevel: string; contextWindow: number }) {
  if (vibeToolDisabled(tool)) return
  const toolName = t(vibeToolLabelKey(tool))
  const request = ++vibeSelectionRequest
  if (model !== undefined) setVibeModel(tool, model)
  else if (props.modelValue?.mode === 'vibe_coding' && props.modelValue.executionTool === tool) {
    vibeModels.value[tool] = props.modelValue.modelName || ''
  }
  const modelName = selectedVibeModel(tool)
  if (request !== vibeSelectionRequest || !isOpen.value) return
  if (tool === 'codex' && isDesktopRuntime()) {
    // 收起下拉菜单再授权，避免弹窗抢焦点触发菜单关闭而丢失已选工具。
    isOpen.value = false
    await nextTick()
    const revision = vibeSelectionRequest
    try { if (!await ensureCodexSync() || revision !== vibeSelectionRequest) return }
    catch (e) { message.error(syncError(e)); return }
  }
  writeRecentVibeTool(tool)
  const thinkingLevel = isQoderCLI(tool) && modelName
    ? parameters?.thinkingLevel ?? (props.modelValue?.executionTool === tool && props.modelValue.modelName === modelName ? props.modelValue.thinkingLevel : undefined)
    : undefined
  const contextWindow = isQoderCLI(tool) && modelName
    ? parameters?.contextWindow ?? (props.modelValue?.executionTool === tool && props.modelValue.modelName === modelName ? props.modelValue.contextWindow : undefined)
    : undefined
  const selection: ExecutionModeSelection = {
    mode: 'vibe_coding',
    executionTool: tool,
    modelName,
    thinkingLevel,
    contextWindow,
    displayName: [`${t('workflows.task.create.vibeCodingMode')} · ${toolName}`, modelName, thinkingLevel, contextWindow && formatContextWindow(contextWindow)].filter(Boolean).join(' · '),
  }
  emit('update:modelValue', selection)
  emit('select', selection)
  isOpen.value = false
}

function handleCliTypeChange(cliType: unknown) {
  selectedCliModel.value = cliType ? DEFAULT_CLI_MODEL : ''
}

function confirmCliSelection() {
  if (!selectedCliType.value || !selectedCliModel.value) return
  const cliName = cliDisplayName(selectedCliType.value)
  const selection: ExecutionModeSelection = {
    mode: 'cli',
    executionTool: selectedCliType.value,
    modelName: selectedCliModel.value,
    thinkingLevel: selectedThinkingLevel.value,
    contextWindow: selectedContextWindow.value,
    displayName: `${t('workflows.task.common.directExecution')} · ${cliName} (${modelLabel(selectedCliModel.value)})`,
  }
  emit('update:modelValue', selection)
  emit('select', selection)
  isOpen.value = false
}

async function handleOpenChange(open: boolean) {
  isOpen.value = open
  if (open) {
    void pipelineStore.loadPipelines()
    void expertGroupStore.load()
    void loadCliOptions()
    void ensureCliNamesLoaded()
    try {
      codexCapability.value = await loadVibeToolsCapability()
    } catch {
      // ignore
    }
  }
}

onMounted(() => {
  void ensureCliNamesLoaded()
  if (props.modelValue?.mode === 'cli' && props.modelValue.executionTool) {
    selectedCliType.value = props.modelValue.executionTool
    selectedCliModel.value = props.modelValue.modelName || DEFAULT_CLI_MODEL
    selectedThinkingLevel.value = props.modelValue.thinkingLevel || ''
    selectedContextWindow.value = props.modelValue.contextWindow || 0
    resetThinkingDrafts()
  }
})
</script>

<style scoped>
.vibe-tool-button { display: flex; align-items: center; gap: 8px; min-width: 0; min-height: 24px; flex: 1; padding: 0; border: 0; border-radius: 6px; background: transparent; color: inherit; font: inherit; text-align: left; cursor: pointer; }
.vibe-tool-button:disabled { color: #8c8c8c; cursor: not-allowed; }
.vibe-tool-button:focus-visible { outline: 2px solid #3157e2; outline-offset: 2px; }
.exec-mode-default-trigger {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 10px;
  border: 1px solid #e5e7eb;
  border-radius: 6px;
  background: #f9f9f9;
  color: #595959;
  font-size: 13px;
  cursor: pointer;
  transition: all 0.2s;
}

.exec-mode-default-trigger:hover {
  background: #f5f6f8;
  border-color: #d9d9d9;
}

.exec-mode-default-trigger.is-selected {
  background: #e5efff;
  border-color: #9bbaf8;
  color: #3157e2;
}

.trigger-text {
  max-width: 220px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.exec-mode-overlay {
  position: relative;
}

.exec-mode-panel {
  width: 320px;
  max-width: calc(100vw - 32px);
  max-height: 480px;
  background: #ffffff;
  border-radius: 10px;
  box-shadow: 0 10px 25px -5px rgba(0, 0, 0, 0.1), 0 8px 10px -6px rgba(0, 0, 0, 0.1);
  border: 1px solid #f0f0f0;
  padding: 8px 6px;
  overflow-y: auto;
}

.mode-section-heading {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 8px 4px;
  font-size: 12px;
  font-weight: 600;
  color: #8c8c8c;
}

.section-icon {
  font-size: 14px;
}

.section-logo {
  width: 14px;
  height: 14px;
}

.mode-loading {
  padding: 8px;
  text-align: center;
}

.mode-empty {
  padding: 6px 8px;
  color: #bfbfbf;
  font-size: 12px;
}

.mode-items-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.mode-item {
  width: 100%;
  min-height: 34px;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 8px;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: #262626;
  font-size: 13px;
  cursor: pointer;
  text-align: left;
  transition: background-color 180ms ease, color 180ms ease;
}

.mode-item:hover:not(:disabled) {
  background: #f5f6f8;
}

.mode-item.is-selected {
  background: #e5efff;
  color: #3157e2;
}

.mode-item:focus-visible {
  outline: 2px solid #3157e2;
  outline-offset: 1px;
}

.mode-item:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.mode-item__avatar {
  width: 18px;
  height: 18px;
  border-radius: 4px;
  object-fit: cover;
}

.mode-item__avatar-fallback {
  width: 18px;
  height: 18px;
  border-radius: 4px;
  background: #e5e7eb;
  color: #595959;
  font-size: 11px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.mode-item__name {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.check-icon {
  color: #3157e2;
  font-size: 13px;
}

.direct-cli-form {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 6px 8px;
}

.direct-cli-toolbar {
  display: grid;
  grid-template-columns: 1fr auto;
  align-items: center;
  gap: 6px;
}

.direct-cli-toolbar :deep(.model-read-btn) {
  justify-self: start;
}

.direct-cli-toolbar :deep(.model-read-notice) {
  grid-column: 1 / -1;
}

.cli-select {
  width: 100%;
}

.cli-confirm-btn {
  margin-top: 2px;
  height: 28px;
  padding: 0 12px;
  background: #3157e2;
  color: #ffffff;
  border: none;
  border-radius: 8px;
  font-size: 13px;
  cursor: pointer;
  transition: background-color 180ms ease;
}

.cli-confirm-btn:hover:not(:disabled) {
  background: #2747c2;
}

.cli-confirm-btn:focus-visible {
  outline: 2px solid #3157e2;
  outline-offset: 2px;
}

.cli-confirm-btn:disabled {
  background: #d9d9d9;
  cursor: not-allowed;
}
@media (prefers-reduced-motion: reduce) {
  .exec-mode-default-trigger,
  .mode-item,
  .cli-confirm-btn { transition: none; }
}
</style>
