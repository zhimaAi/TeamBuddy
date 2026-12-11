<template>
  <div v-if="showThinking || showWindow" class="qoder-parameters" :class="{ 'qoder-parameters--inline': inline }">
    <div v-if="showThinking" class="qoder-parameter">
      <div class="qoder-parameter__heading">
        <label v-if="inline" :id="`${id}-thinking`" :for="`${id}-thinking-input`">{{ t('components.cliThinking.title') }}</label>
        <span v-else :id="`${id}-thinking`">{{ t('components.cliThinking.title') }}</span>
        <small v-if="thinking?.default_level">{{ t('components.cliModelParams.defaultValue', { value: levelLabel(thinking.default_level) }) }}</small>
      </div>
      <div v-if="modelValue && !loading && !levels.some(level => level.value === modelValue)" aria-live="polite">
        <p class="qoder-parameter__warning" role="status">
          <ExclamationCircleOutlined aria-hidden="true" />
          <span>{{ t('components.cliThinking.saved', { level: levelLabel(modelValue) }) }}</span>
        </p>
      </div>
      <a-select
        v-if="inline"
        :id="`${id}-thinking-input`"
        :value="modelValue"
        :options="thinkingOptions"
        :disabled="disabled"
        @change="chooseLevel"
      />
      <a-radio-group
        v-else
        class="qoder-parameter__efforts"
        role="radiogroup"
        :aria-labelledby="`${id}-thinking`"
        :value="modelValue"
        :name="`${id}-effort`"
        :disabled="disabled"
        @change="chooseLevel($event.target.value)"
      >
        <a-radio-button v-for="item in thinkingOptions" :key="item.value" :value="item.value" :disabled="item.disabled">{{ item.label }}</a-radio-button>
      </a-radio-group>
    </div>
    <div v-if="showWindow" class="qoder-parameter">
      <div class="qoder-parameter__heading" :id="`${id}-window`">
        <span>{{ t('components.cliModelParams.contextWindow') }}</span>
        <small v-if="window?.default_tokens">{{ t('components.cliModelParams.defaultValue', { value: formatContextWindow(window.default_tokens) }) }}</small>
      </div>
      <div v-if="contextWindow && !loading && !window?.options.includes(contextWindow)" aria-live="polite">
        <p class="qoder-parameter__warning" role="status">
          <ExclamationCircleOutlined aria-hidden="true" />
          <span>{{ t('components.cliModelParams.savedWindow', { value: formatContextWindow(contextWindow) }) }}</span>
        </p>
      </div>
      <a-radio-group
        class="qoder-parameter__windows"
        role="radiogroup"
        :aria-labelledby="`${id}-window`"
        :value="contextWindow"
        :name="`${id}-context`"
        :disabled="disabled"
        @change="chooseWindow($event.target.value)"
      >
        <a-radio-button :value="0">{{ t('components.cliModelParams.follow') }}</a-radio-button>
        <a-radio-button v-for="tokens in windows" :key="tokens" :value="tokens">{{ formatContextWindow(tokens) }}</a-radio-button>
        <a-radio-button v-if="contextWindow && !windows.length && window?.options.includes(contextWindow)" :value="contextWindow" disabled>
          {{ formatContextWindow(contextWindow) }}
        </a-radio-button>
      </a-radio-group>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, useId } from 'vue'
import { ExclamationCircleOutlined } from '@ant-design/icons-vue'
import { useAppI18n } from '@/i18n'
import { useCLIModelCatalogStore } from '@/stores/cli-models'
import { formatContextWindow } from '@/utils/cliModelOptions'

const props = withDefaults(defineProps<{
  cliType: string
  modelName: string
  modelValue?: string
  contextWindow?: number
  taskUuid?: string
  channelType?: string
  inline?: boolean
  disabled?: boolean
}>(), { modelValue: '', contextWindow: 0 })
const emit = defineEmits<{ 'update:modelValue': [value: string]; 'update:contextWindow': [value: number] }>()
const { t } = useAppI18n()
const directories = useCLIModelCatalogStore()
const id = `qoder-parameters-${useId()}`
const scope = computed(() => ({ taskUuid: props.taskUuid, channelType: props.channelType }))
const loading = computed(() => directories.isLoading(props.cliType, scope.value))
const option = computed(() => {
  const catalog = directories.catalog(props.cliType, scope.value)
  if (catalog?.catalog_meta?.state !== 'fresh') return undefined
  return catalog.model_options?.find(option => option.id === props.modelName)
    || catalog.model_options?.find(option => option.aliases?.includes(props.modelName))
})
const thinking = computed(() => option.value?.thinking)
const levels = computed(() => thinking.value?.status === 'supported' && thinking.value.state === 'fresh' ? thinking.value.levels || [] : [])
const window = computed(() => option.value?.context_window)
const windows = computed(() => (window.value?.options.length || 0) > 1 ? window.value?.options || [] : [])
const showThinking = computed(() => !!props.modelValue || levels.value.length > 0)
const showWindow = computed(() => !!props.contextWindow || windows.value.length > 0)
const levelLabels: Record<string, string> = { none: 'none', minimal: 'minimal', low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: 'max' }
function levelLabel(level: string) {
  return levelLabels[level] ? t(`components.cliThinking.${levelLabels[level]}`) : level
}
const thinkingOptions = computed(() => [
  { value: '', label: t('components.cliThinking.follow'), disabled: false },
  ...levels.value.map(level => ({ value: level.value, label: levelLabel(level.value), disabled: false })),
  ...(props.modelValue && !levels.value.some(level => level.value === props.modelValue)
    ? [{ value: props.modelValue, label: levelLabel(props.modelValue), disabled: true }] : []),
])
function chooseLevel(value: string) {
  if (props.disabled || (value && !levels.value.some(level => level.value === value))) return
  emit('update:modelValue', value)
}
function chooseWindow(tokens: number) {
  if (props.disabled || (tokens && !windows.value.includes(tokens))) return
  emit('update:contextWindow', tokens)
}
</script>

<style scoped>
.qoder-parameters { display: grid; gap: 14px; }
.qoder-parameters--inline {
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 250px), 1fr));
  padding: 12px;
  border: 1px solid #eceef2;
  border-radius: 12px;
  background: #fbfbfc;
}
.qoder-parameter { min-width: 0; display: grid; gap: 6px; }
.qoder-parameter__heading { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 4px 8px; font-size: 12px; font-weight: 600; color: #262626; }
.qoder-parameter__heading small { color: #595959; font-size: 12px; font-weight: 400; font-variant-numeric: tabular-nums; }
.qoder-parameter__warning {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  margin: 0;
  padding: 6px 8px;
  border: 1px solid #f7dec2;
  background: #fff5e5;
  color: #595959;
  border-radius: 8px;
  font-size: 12px;
  line-height: 18px;
  overflow-wrap: anywhere;
}
.qoder-parameter__warning :deep(.anticon) { margin-top: 3px; color: #ed744a; flex: 0 0 auto; }
.qoder-parameter__efforts { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; }
.qoder-parameter__efforts :deep(.ant-radio-button-wrapper) {
  min-height: 30px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid #dfe5ee;
  border-radius: 8px;
  background: #ffffff;
  color: #262626;
  font-size: 12px;
  text-align: center;
  padding-inline: 6px;
  transition: border-color 180ms ease, background-color 180ms ease, color 180ms ease;
}
.qoder-parameter__efforts :deep(.ant-radio-button-wrapper)::before { display: none; }
.qoder-parameter__efforts :deep(.ant-radio-button-wrapper:first-child) { grid-column: 1 / -1; }
.qoder-parameter__efforts :deep(.ant-radio-button-wrapper:not(.ant-radio-button-wrapper-disabled):hover) {
  border-color: #93b4f8;
  background: #f8faff;
  color: #3157e2;
}
.qoder-parameter__efforts :deep(.ant-radio-button-wrapper-checked) {
  background: #e5efff;
  border-color: #3157e2;
  color: #3157e2;
  font-weight: 500;
}
.qoder-parameter__efforts :deep(.ant-radio-button-wrapper:has(:focus-visible)) {
  outline: 2px solid #3157e2;
  outline-offset: 1px;
}
.qoder-parameter__windows { display: flex; flex-wrap: wrap; gap: 3px; padding: 3px; border-radius: 10px; background: #edeff2; font-variant-numeric: tabular-nums; }
.qoder-parameter__windows :deep(.ant-radio-button-wrapper) {
  flex: 1 0 auto;
  min-height: 28px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  text-align: center;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: #595959;
  font-size: 12px;
  padding-inline: 8px;
  transition: background-color 180ms ease, color 180ms ease, box-shadow 180ms ease;
}
.qoder-parameter__windows :deep(.ant-radio-button-wrapper)::before { display: none; }
.qoder-parameter__windows :deep(.ant-radio-button-wrapper:not(.ant-radio-button-wrapper-disabled):hover) { color: #262626; }
.qoder-parameter__windows :deep(.ant-radio-button-wrapper-checked) {
  background: #ffffff;
  color: #3157e2;
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.08);
}
.qoder-parameter__windows :deep(.ant-radio-button-wrapper:has(:focus-visible)) {
  outline: 2px solid #3157e2;
  outline-offset: 1px;
}
@media (prefers-reduced-motion: reduce) {
  .qoder-parameter__efforts :deep(.ant-radio-button-wrapper),
  .qoder-parameter__windows :deep(.ant-radio-button-wrapper) { transition: none; }
}
</style>
