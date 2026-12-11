<template>
  <a-popover v-model:open="open" trigger="click" placement="bottomRight" :arrow="false" :get-popup-container="getPopupContainer" :overlay-style="{ zIndex: 1600 }" :overlay-inner-style="{ padding: '12px', borderRadius: '16px' }">
    <template #content>
      <div class="vibe-model-menu" @click.stop>
        <div class="vibe-model-heading">
          <span>{{ t('workflows.task.assign.chooseModel') }}</span>
          <CliModelReadButton :cli-type="cliType" :disabled="disabled" />
        </div>
        <a-spin :spinning="modelLoading">
          <a-radio-group :value="draftModel" class="vibe-model-options" @change="selectModel($event.target.value)">
            <a-radio v-for="model in options" :key="model.value" :value="model.value" :title="model.label" @click="!isQoderCLI(tool) && model.value === modelValue && selectModel(model.value)">
              {{ model.label }}
            </a-radio>
          </a-radio-group>
        </a-spin>
        <div v-if="isQoderCLI(tool)" class="vibe-model-parameters">
          <QoderModelParameters v-if="draftModel" :cli-type="cliType" :model-name="draftModel" v-model="draftThinking" v-model:context-window="draftWindow" :disabled="disabled" />
          <small v-if="!draftModel">{{ t('components.cliModelParams.vibeSelectModelHint') }}</small>
          <small v-else-if="!catalogFresh && !modelLoading">{{ t('components.cliModelParams.vibeReadModelHint') }}</small>
          <small v-if="draftModel">{{ t('components.cliModelParams.firstLaunch') }}</small>
          <a-button size="small" type="primary" :disabled="disabled" @click="applyQoderModel">{{ t('components.cliModelParams.apply') }}</a-button>
        </div>
      </div>
    </template>
    <button type="button" class="vibe-model-trigger" :class="{ 'is-configured': !!modelValue || !!thinkingLevel || !!contextWindow }" :disabled="disabled" :title="label" @click.stop>
      {{ label }}
    </button>
  </a-popover>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useAppI18n } from '@/i18n'
import { formatContextWindow, isQoderCLI } from '@/utils/cliModelOptions'
import QoderModelParameters from '@/components/QoderModelParameters.vue'
import CliModelReadButton from '@/components/CliModelReadButton.vue'
import { useCLIModelCatalogStore } from '@/stores/cli-models'
import { vibeToolDefinition } from '@/composables/useVibeCoding'

const props = defineProps<{
  tool: string
  modelValue: string
  thinkingLevel?: string
  contextWindow?: number
  selected?: boolean
  disabled?: boolean
  getPopupContainer?: (triggerNode: HTMLElement) => HTMLElement
}>()
const emit = defineEmits<{
  (e: 'update:modelValue', value: string): void
  (e: 'apply-qoder', config: { modelName: string; thinkingLevel: string; contextWindow: number }): void
}>()
const { t } = useAppI18n()
const directories = useCLIModelCatalogStore()
const cliType = computed(() => vibeToolDefinition(props.tool)?.cliType || '')
const catalogFresh = computed(() => directories.catalog(cliType.value)?.catalog_meta?.state === 'fresh')
const modelOptions = computed(() => directories.catalog(cliType.value)?.models || [])
const modelLoading = computed(() => directories.isLoading(cliType.value))
const open = ref(false)
const draftModel = ref('')
const draftThinking = ref('')
const draftWindow = ref(0)
const label = computed(() => [props.modelValue, props.thinkingLevel, props.contextWindow && formatContextWindow(props.contextWindow)].filter(Boolean).join(' · ') || t(props.selected
  ? 'workflows.task.assign.vibeModelDefault'
  : 'workflows.task.assign.vibeModelConfigure'))
const options = computed(() => [
  { value: '', label: t('workflows.task.assign.vibeModelDefault') },
  ...[...new Set([...modelOptions.value, props.modelValue, draftModel.value].filter(Boolean))].map(model => ({ value: model, label: model })),
])

function selectModel(model: string) {
  if (isQoderCLI(props.tool)) {
    if (draftModel.value === model) return
    draftModel.value = model
    draftThinking.value = model === props.modelValue ? props.thinkingLevel || '' : ''
    draftWindow.value = model === props.modelValue ? props.contextWindow || 0 : 0
    return
  }
  emit('update:modelValue', model)
  open.value = false
}

function applyQoderModel() {
  emit('apply-qoder', { modelName: draftModel.value, thinkingLevel: draftThinking.value, contextWindow: draftWindow.value })
  open.value = false
}
watch(open, value => {
  if (!value) return
  draftModel.value = props.modelValue
  draftThinking.value = props.thinkingLevel || ''
  draftWindow.value = props.contextWindow || 0
}, { flush: 'sync' })
watch(() => props.disabled, value => { if (value) open.value = false })
</script>

<style scoped>
.vibe-model-trigger {
  overflow: hidden;
  max-width: 240px;
  flex: 0 1 auto;
  min-width: 24px;
  min-height: 26px;
  padding: 2px 9px;
  border: 1px solid #dce6fb;
  border-radius: 999px;
  background: #f4f8ff;
  color: #3157e2;
  font-size: 12px;
  font-weight: 500;
  line-height: 20px;
  font-variant-numeric: tabular-nums;
  text-overflow: ellipsis;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 180ms ease, border-color 180ms ease, color 180ms ease;
}
.vibe-model-trigger:hover:not(:disabled) {
  background: #e5efff;
  border-color: #b5ccfa;
}
.vibe-model-trigger.is-configured {
  background: #e5efff;
  border-color: #9bbaf8;
}
.vibe-model-trigger:disabled {
  border-color: #eceef2;
  background: #f5f6f8;
  color: #8c8c8c;
  cursor: default;
}
.vibe-model-trigger:focus-visible { outline: 2px solid #3157e2; outline-offset: 2px; }
.vibe-model-menu { width: 320px; max-width: min(320px, calc(100vw - 32px)); }
.vibe-model-heading { display: grid; grid-template-columns: 1fr auto; align-items: center; gap: 6px; margin-bottom: 10px; font-size: 13px; font-weight: 600; color: #262626; }
.vibe-model-heading :deep(.model-read-notice) { grid-column: 1 / -1; font-weight: 400; }
.vibe-model-options { display: flex; max-height: 220px; overflow-y: auto; flex-direction: column; gap: 2px; width: 100%; }
.vibe-model-options :deep(.ant-radio-wrapper) {
  width: 100%;
  margin: 0;
  padding: 7px 10px;
  border-radius: 8px;
  font-size: 13px;
  line-height: 20px;
  overflow-wrap: anywhere;
  transition: background-color 180ms ease, color 180ms ease;
}
.vibe-model-options :deep(.ant-radio-wrapper:hover) { background: #f5f6f8; }
.vibe-model-options :deep(.ant-radio-wrapper-checked) { background: #e5efff; color: #3157e2; font-weight: 500; }
.vibe-model-parameters { display: grid; gap: 10px; padding-top: 10px; margin-top: 10px; border-top: 1px solid #f0f0f0; }
.vibe-model-parameters small { color: #8c8c8c; font-size: 12px; line-height: 18px; }
.vibe-model-parameters > .ant-btn { justify-self: end; }
@media (prefers-reduced-motion: reduce) {
  .vibe-model-trigger,
  .vibe-model-options :deep(.ant-radio-wrapper) { transition: none; }
}
</style>
