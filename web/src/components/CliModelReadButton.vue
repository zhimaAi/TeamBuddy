<template>
  <a-button
    v-if="cliType"
    type="link"
    size="small"
    class="model-read-btn"
    :loading="loading"
    :disabled="disabled"
    @click.stop="readModels"
  >
    <template #icon><ReloadOutlined aria-hidden="true" /></template>
    {{ t(reason === 'login_required' ? 'components.cliSelect.readModelsAgain' : 'components.cliSelect.readModels') }}
  </a-button>
  <div v-if="notice" role="status" aria-live="polite" class="model-read-notice" :class="{ 'model-read-notice--error': failed }">
    <component :is="failed ? CloseCircleOutlined : InfoCircleOutlined" aria-hidden="true" />
    <span>{{ notice }}</span>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { CloseCircleOutlined, InfoCircleOutlined, ReloadOutlined } from '@ant-design/icons-vue'
import { cliModelReadIssueKey } from '@/utils/cliModelOptions'
import { useAppI18n } from '@/i18n'
import { useCLIModelCatalogStore } from '@/stores/cli-models'

const props = defineProps<{ cliType: string; taskUuid?: string; channelType?: string; disabled?: boolean }>()
const { t } = useAppI18n()
const directories = useCLIModelCatalogStore()
const scope = computed(() => ({ taskUuid: props.taskUuid, channelType: props.channelType }))
const loading = computed(() => directories.isLoading(props.cliType, scope.value))
const catalog = computed(() => directories.catalog(props.cliType, scope.value))
const reason = computed(() => catalog.value?.catalog_meta?.reason)
const failed = computed(() => reason.value === 'read_failed' || !!directories.error(props.cliType, scope.value))
const notice = computed(() => {
  if (reason.value) return t(cliModelReadIssueKey(props.cliType, reason.value), { command: props.cliType === 'qoder-cn' ? 'qoderclicn' : 'qodercli' })
  return directories.error(props.cliType, scope.value)
    || (catalog.value && !catalog.value.models.length ? t('components.cliSelect.noReadableModels') : '')
})

async function readModels() {
  try {
    await directories.read(props.cliType, scope.value)
  } catch {
    // Store 的错误在当前字段旁展示。
  }
}
</script>


<style scoped>
.model-read-btn {
  display: inline-flex;
  align-items: center;
  min-height: 24px;
  padding: 0 8px;
  border-radius: 999px;
  font-size: 12px;
  transition: background-color 180ms ease, color 180ms ease;
}
.model-read-btn:hover:not(:disabled) { background: #e5efff; color: #3157e2; }
.model-read-btn:focus-visible { outline: 2px solid #3157e2; outline-offset: 2px; }
.model-read-notice {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  padding: 6px 8px;
  border: 1px solid #f7dec2;
  border-radius: 8px;
  background: #fff5e5;
  color: #595959;
  font-size: 12px;
  line-height: 18px;
  overflow-wrap: anywhere;
}
.model-read-notice :deep(.anticon) { margin-top: 3px; color: #b15a24; flex: 0 0 auto; }
.model-read-notice--error { border-color: #fecaca; background: #fef2f2; }
.model-read-notice--error :deep(.anticon) { color: #d32d3d; }
@media (prefers-reduced-motion: reduce) { .model-read-btn { transition: none; } }
</style>
