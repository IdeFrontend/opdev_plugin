<script setup lang="ts">
import {
  computed, onMounted, onUnmounted, ref, shallowRef, watch,
} from 'vue';
import i18next, { t } from 'i18next';
import { ProfilingReport } from '@huawei/profiling-report';
import type {
  CannbotScope, CannbotSessionState, CannbotSessions,
} from '@huawei/profiling-report';

import { vscode } from '@web/utils/vscode';
import { useProfilingReportTheme } from './composables/useProfilingReportTheme';

/** Members `<ProfilingReport>` exposes for the host (`defineExpose` in the library). */
type ProfilingReportHandle = {
  selectedOperatorId?: string | null;
};

const { theme } = useProfilingReportTheme();

/** IDE/extension language injected into the webview; library accepts en* / zh* prefixes. */
const locale = (i18next.resolvedLanguage ?? 'en').toLowerCase();

const source = shallowRef<Uint8Array | null>(null);
const fileName = ref('');
const filePath = ref('');
const collectedAt = ref('');
const isLoading = ref(true);
const error = ref<string | null>(null);
const reportRef = ref<ProfilingReportHandle | null>(null);
const performanceHintsPublished = ref(false);
/** 每个 scope 最新的 cannwork 会话状态（宿主全量推送，驱动库内三态按钮）。 */
const cannbotSessions = ref<CannbotSessions>({});

/**
 * The host mirrors the report's selected operator into the Problems view, so
 * the published hints always describe the operator the user is looking at.
 * A flat report (single operator) exposes no id and nothing has to be sent.
 */
watch(
  () => reportRef.value?.selectedOperatorId,
  (operatorId) => {
    if (typeof operatorId !== 'string' || operatorId.length === 0) {
      return;
    }

    try {
      vscode.postMessage({
        command: 'profilingReportOperatorChanged',
        operatorId,
      });
    }
    catch {
      // Host not ready yet: the host republishes hints on its own triggers.
    }
  },
  { immediate: true },
);

/** Report identity for the cannbot payload (name / absolute path / collection time). */
const reportMeta = computed(() => ({
  name: fileName.value,
  path: filePath.value,
  collectedAt: collectedAt.value,
}));

const handleMessage = (e: MessageEvent) => {
  const message = e.data;

  if (message?.command === 'performanceHintsPublishedChanged' && typeof message.published === 'boolean') {
    performanceHintsPublished.value = message.published;

    return;
  }

  if (message?.command === 'cannbotSessionsChanged' && Array.isArray(message.sessions)) {
    // 全量替换：数组 → scope→session 映射，宿主保证每次推送覆盖全部 scope。
    const sessions = message.sessions as CannbotSessionState[];

    cannbotSessions.value = Object.fromEntries(sessions.map((session) => [
      session.scope,
      {
        sessionId: session.sessionId,
        status: session.status,
      },
    ] as const));

    return;
  }

  if (message?.command === 'loadProfilingReportFailed' && typeof message.error === 'string') {
    source.value = null;
    error.value = message.error;
    isLoading.value = false;

    return;
  }

  if (message?.command === 'loadProfilingReport' && typeof message.uri === 'string') {
    void (async () => {
      try {
        isLoading.value = true;
        error.value = null;

        const response = await fetch(message.uri);

        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }

        const buffer = await response.arrayBuffer();

        source.value = new Uint8Array(buffer);
        fileName.value = message.fileName ?? '';
        filePath.value = typeof message.filePath === 'string' ? message.filePath : '';
        collectedAt.value = typeof message.collectedAt === 'string' ? message.collectedAt : '';
        isLoading.value = false;
      }
      catch {
        source.value = null;
        error.value = t('profilingReport.fetchFailed');
        isLoading.value = false;
      }
    })();
  }
};

/**
 * Host environment the library sees: hints published in Problems → vscode routing,
 * otherwise the internal dock.
 */
const environment = computed(() => (performanceHintsPublished.value ? 'vscode' : 'browser'));

/** 性能分析 详情 under vscode routing: ask the host to reveal the published hints in Problems. */
const onOpenPerformanceHintsInProblems = () => {
  try {
    vscode.postMessage({ command: 'showPerformanceHintsInProblems' });
  }
  catch {
    // Host not ready: the indicator is hidden again once the state is false.
  }
};

onMounted(() => {
  window.addEventListener('message', handleMessage);
  vscode.postMessage({ command: 'profilingReportReady' });
});

onUnmounted(() => {
  window.removeEventListener('message', handleMessage);
});

const onReady = () => {
  isLoading.value = false;
};

const onError = (err: { message: string;
  cause?: unknown }) => {
  error.value = err.message;
  isLoading.value = false;
};

/**
 * Relay the assembled cannbot payload (section snapshot + prompt) to the extension host.
 * The payload embeds Vue reactive view-model objects (proxies) which the webview
 * postMessage structured clone cannot serialize — deep-plain them via a JSON
 * round-trip first, otherwise postMessage throws DataCloneError.
 */
const onCannbotRequest = (payload: unknown) => {
  const plainPayload = JSON.parse(JSON.stringify(payload ?? {}));

  vscode.postMessage({
    command: 'cannbotRequest',
    payload: plainPayload,
  });
};

/** 会话动作载荷是 { scope } 原始字符串，无需深拷贝；转发形态与 onCannbotRequest 一致。 */
const onCannbotStop = (scope: CannbotScope) => {
  vscode.postMessage({
    command: 'cannbotStop',
    scope,
  });
};

const onCannbotReference = (scope: CannbotScope) => {
  vscode.postMessage({
    command: 'cannbotReference',
    scope,
  });
};

const onCannbotView = (scope: CannbotScope) => {
  vscode.postMessage({
    command: 'cannbotView',
    scope,
  });
};

/** 执行优化载荷是 { report_path, op_name } 纯字符串原始对象，无需深拷贝；转发形态与 onCannbotRequest 一致。 */
const onPerformOptimization = (payload: unknown) => {
  vscode.postMessage({
    command: 'performOptimization',
    payload,
  });
};

const onOpenCannwork = () => {
  vscode.postMessage({ command: 'openCannwork' });
};
</script>

<template>
  <div class="profiling-report-host">
    <ProfilingReport
      v-if="source"
      ref="reportRef"
      :source="source"
      :theme="theme"
      :locale="locale"
      :title="fileName"
      :report-meta="reportMeta"
      :environment="environment"
      :cannbot-sessions="cannbotSessions"
      @ready="onReady"
      @error="onError"
      @cannbot-request="onCannbotRequest"
      @open-cannbot-stop="onCannbotStop"
      @cannbot-reference="onCannbotReference"
      @cannbot-view="onCannbotView"
      @perform-optimization="onPerformOptimization"
      @open-cannwork="onOpenCannwork"
      @open-performance-hints-in-problems="onOpenPerformanceHintsInProblems"
    />
    <div
      v-else-if="error"
      class="flex flex-col items-center justify-center h-full text-sm text-red-500"
    >
      <p>{{ error }}</p>
    </div>
    <div
      v-else-if="isLoading"
      class="flex flex-col items-center justify-center h-full text-sm text-gray-500"
    >
      <div class="animate-spin rounded-full h-6 w-6 border-2 border-blue-500 border-t-transparent mb-2" />
      <p>{{ t('profilingReport.loading') }}</p>
    </div>
    <div
      v-else
      class="flex flex-col items-center justify-center h-full text-sm text-gray-500"
    >
      <p>{{ t('profilingReport.noData') }}</p>
    </div>
  </div>
</template>

<style scoped>
.profiling-report-host {
  height: 100vh;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

:global(body) {
  margin: 0;
  padding: 0;
  color: var(--vscode-editor-foreground);
  background: var(--vscode-editor-background);
  font-family: var(--vscode-font-family);
  overflow: hidden;
}
</style>
