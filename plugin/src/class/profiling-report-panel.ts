/**
 * Copyright (c) 2025 Huawei Technologies Co., Ltd.
 * This program is free software, you can redistribute it and/or modify it under the terms and conditions of
 * CANN Open Software License Agreement Version 2.0 (the "License").
 * Please refer to the License for details. You may not use this file except in compliance with the License.
 * THIS SOFTWARE IS PROVIDED ON AN "AS IS" BASIS, WITHOUT WARRANTIES OF ANY KIND, EITHER EXPRESS OR IMPLIED,
 * INCLUDING BUT NOT LIMITED TO NON-INFRINGEMENT, MERCHANTABILITY, OR FITNESS FOR A PARTICULAR PURPOSE.
 * See LICENSE in the root of the software repository for the full text of the License.
 */
import * as fs from 'fs';
import * as path from 'path';
import { t } from 'i18next';
import * as vscode from 'vscode';

import {
  computeReportHash,
  isCannbotScope,
  isCannbotSessionStatus,
  loadReportSessions,
  saveSessionId,
} from '@plugin/class/cannbot-session-store';
import type {
  CannbotScope, CannbotSessionStatus,
} from '@plugin/class/cannbot-session-store';
import { HtmlTransformer } from '@plugin/class/html-transformer';
import { CANNWORK_EXTENSION_ID } from '@plugin/helpers/cannwork-extension-support';
import {
  CANN_ASSIST_GET_SESSION_STATUS,
  CANN_ASSIST_INVOKE_AGENT,
  CANN_ASSIST_SET_INPUT_TEXT,
  CANN_ASSIST_STOP_SESSION,
  COMMAND_SHOW_PERFORMANCE_HINTS,
  PROFILING_REPORT_PANEL_TYPE,
  VIEW_PROFILING_REPORT,
} from '@plugin/constants';
import {
  handleThemeRequest,
  registerWebviewThemeBridge,
} from '@plugin/core/view/webview-theme';
import { pickSourceWorkspace } from '@plugin/helpers/read-source-workspace';
import { resolveProfilingSourceFile } from '@plugin/helpers/resolve-profiling-source-file';
import { SettingsLoader } from '@plugin/service/settings-loader';

function normalizeContentLanguage(language: string): 'en' | 'zh-cn' {
  return language.trim()
    .toLowerCase()
    .startsWith('zh')
    ? 'zh-cn'
    : 'en';
}

/** cannbot 转发模板首行的内置提示词：默认调用 tool-perf-analysis 技能分析报告。 */
const CANNBOT_BUILD_IN_PROMPT = '调用技能 tool-perf-analysis 分析下方报告，按其流程与固定框架输出。';

/** 执行优化模板首行的内置提示词：默认调用 tool-ops-tune 技能优化性能。 */
const CANNBOT_OPTIMIZE_PROMPT = '调用技能 tool-ops-tune 优化性能，性能目标提升5%以上，迭代轮次耗时小于5小时；';

/** 会话状态轮询间隔：仅当存在 running 态 scope 时启动，全部结束自停。 */
const CANNBOT_POLL_INTERVAL_MS = 3000;

function toText(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/**
 * 将 payload 中的采集时间（ISO 8601）格式化为 `YYYY-MM-DD HH:mm:ss`（本地时区）。
 * 空值返回空字符串；无法解析时原样返回。
 */
function formatCollectedAt(value: unknown): string {
  const raw = toText(value);

  if (!raw) {
    return raw;
  }

  const date = new Date(raw);

  if (Number.isNaN(date.getTime())) {
    return raw;
  }

  const pad = (part: number) => String(part)
    .padStart(2, '0');

  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} `
    + `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

interface CannworkInvokeAgentResult {
  sessionId?: string | null;
  error?: string;
}

/** 内存态会话条目：宿主是会话状态的唯一来源，webview 只消费推送结果。 */
interface CannbotSessionEntry {
  sessionId: string;
  status: CannbotSessionStatus;
}

/** `cannbotSessionsChanged` 消息载荷元素：一次性全量覆盖所有 scope。 */
interface CannbotSessionPush {
  scope: CannbotScope;
  sessionId: string;
  status: CannbotSessionStatus;
}

/**
 * Host-side reactions to panel lifecycle events. The performance-hints
 * diagnostics service uses them to publish/clear hints so the Problems view
 * follows the active tab and the operator selected inside the report.
 */
export interface ProfilingReportPanelHooks {
  /** Panel tab (de)activated; `active` is `panel.active`. */
  onActiveChanged?(active: boolean): void;
  /** Panel closed: hints published for this report must be dropped. */
  onDispose?(): void;
  /** Webview reported its selected operator (multi-op packs); `null` when none. */
  onOperatorChanged?(operatorId: string | null): void;
  /** New hooks replaced this set (panel reopened): drop subscriptions, keep the published hints intact. */
  onHooksReplaced?(): void;
}

export class ProfilingReportPanel {
  private static openedFiles = new Map<string, ProfilingReportPanel>();

  private themeDisposable: vscode.Disposable | undefined;

  private themeMessageDisposable: vscode.Disposable | undefined;

  private panelDisposeDisposable: vscode.Disposable | undefined;

  private viewStateDisposable: vscode.Disposable | undefined;

  private disposed = false;

  private webviewReady = false;

  private pendingFilePath: string | undefined;

  /** Report path the panel is showing; used by the "open in Problems" click handler. */
  private filePath: string | undefined;

  /** Publish-state to forward once the webview becomes ready (posted after the pending load). */
  private pendingPublishedState: boolean | undefined;

  /**
   * Operator the retained webview last reported. Survives hook replacement and
   * tab hide (`retainContextWhenHidden`), so a reopen can republish the same
   * scope even when Vue does not re-fire its selection watch.
   */
  private selectedOperatorId: string | undefined;

  /** 每个 scope 最新的 cannwork 会话（内存态；宿主是会话状态的唯一来源）。 */
  private cannbotSessions: Partial<Record<CannbotScope, CannbotSessionEntry>> = {};

  /** 当前报告内容的 SHA-256（持久化映射的 key）；报告加载时计算，读不到文件时为 undefined。 */
  private reportHash: string | undefined;

  /** 会话状态轮询定时器；仅存在 running 态 scope 时启动，全部结束自停。 */
  private cannbotPollTimer: ReturnType<typeof setInterval> | undefined;

  /** webview 未就绪时缓存的会话状态推送（ready 后补发一次）。 */
  private pendingCannbotSessions: CannbotSessionPush[] | undefined;

  private hooks: ProfilingReportPanelHooks | undefined;

  private constructor(
    private readonly panel: vscode.WebviewPanel,
    private readonly context: vscode.ExtensionContext,
    hooks?: ProfilingReportPanelHooks,
  ) {
    this.hooks = hooks;
    this.themeMessageDisposable = this.panel.webview.onDidReceiveMessage((message: unknown) => {
      handleThemeRequest(this.panel.webview, message);

      if (!message || typeof message !== 'object') {
        return;
      }

      const command = (message as { command?: unknown }).command;

      if (command === 'profilingReportReady') {
        this.webviewReady = true;

        if (this.pendingFilePath) {
          const filePath = this.pendingFilePath;

          this.pendingFilePath = undefined;
          void this.loadFile(filePath);
        }

        if (this.pendingPublishedState !== undefined) {
          const published = this.pendingPublishedState;

          this.pendingPublishedState = undefined;
          void this.panel.webview.postMessage({
            command: 'performanceHintsPublishedChanged',
            published,
          });
        }

        if (this.pendingCannbotSessions !== undefined) {
          const sessions = this.pendingCannbotSessions;

          this.pendingCannbotSessions = undefined;
          void this.panel.webview.postMessage({
            command: 'cannbotSessionsChanged',
            sessions,
          });
        }

        return;
      }

      if (
        message
        && typeof message === 'object'
        && (message as { command?: unknown }).command === 'cannbotRequest'
      ) {
        void this.handleCannbotRequest((message as { payload?: unknown }).payload);
      }

      if (command === 'cannbotStop') {
        void this.handleCannbotStop((message as { scope?: unknown }).scope);
      }

      if (command === 'cannbotReference') {
        this.handleCannbotReference((message as { scope?: unknown }).scope);
      }

      if (command === 'cannbotView') {
        this.handleCannbotView((message as { scope?: unknown }).scope);
      }

      if (command === 'performOptimization') {
        void this.handlePerformOptimization((message as { payload?: unknown }).payload);
      }

      if (command === 'openCannwork') {
        void this.handleOpenCannwork();
      }

      if (command === 'profilingReportOperatorChanged') {
        const operatorId = (message as { operatorId?: unknown }).operatorId;

        this.selectedOperatorId = typeof operatorId === 'string' && operatorId ? operatorId : undefined;
        this.hooks?.onOperatorChanged?.(this.selectedOperatorId ?? null);
      }

      if (command === 'showPerformanceHintsInProblems') {
        if (this.filePath) {
          void vscode.commands.executeCommand(COMMAND_SHOW_PERFORMANCE_HINTS, this.filePath);
        }
      }

      if (command === 'resolveSourceFile') {
        void this.handleResolveSourceFile(message as {
          requestId?: unknown;
          fileName?: unknown;
          basename?: unknown;
        });
      }

      if (command === 'pickSourceWorkspace') {
        void this.handlePickSourceWorkspace(message as {
          requestId?: unknown;
          requests?: unknown;
        });
      }
    });
    this.viewStateDisposable = this.panel.onDidChangeViewState(() => {
      this.hooks?.onActiveChanged?.(this.panel.active);
    });
    this.panelDisposeDisposable = this.panel.onDidDispose(() => {
      this.dispose();
    });
  }

  /**
   * Operator selection retained by an already-open panel for `filePath`, if any.
   * Used to seed hint publishing when the panel is reused without a Vue re-emit.
   */
  public static retainedOperatorId(filePath: string): string | undefined {
    const existing = ProfilingReportPanel.openedFiles.get(filePath);

    return existing && !existing.disposed ? existing.selectedOperatorId : undefined;
  }

  /** True when a live panel is already hosting `filePath`. */
  public static isOpen(filePath: string): boolean {
    const existing = ProfilingReportPanel.openedFiles.get(filePath);

    return !!(existing && !existing.disposed);
  }

  /**
   * Show the report panel of `filePath`, reusing an already open one, and
   * return the instance so the caller can push state into its webview (the
   * performance-hints publish flag). The instance returned after a failed
   * `initializeHtml` is already disposed: calls on it are no-ops.
   */
  public static async createOrShow(
    context: vscode.ExtensionContext,
    filePath: string,
    hooks?: ProfilingReportPanelHooks,
  ): Promise<ProfilingReportPanel> {
    const reused = await ProfilingReportPanel.reuseIfOpen(filePath, hooks);

    if (reused) {
      return reused;
    }

    const webRootUri = vscode.Uri.joinPath(context.extensionUri, 'out', 'web');
    const fileDirUri = vscode.Uri.file(path.dirname(filePath));
    const panel = vscode.window.createWebviewPanel(
      PROFILING_REPORT_PANEL_TYPE,
      t('profilingReport.title'),
      vscode.ViewColumn.Active,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [
          webRootUri,
          fileDirUri,
        ],
      },
    );

    return ProfilingReportPanel.mount(panel, context, filePath, hooks);
  }

  /**
   * Host the report inside an existing webview (custom editor tab). Prefer this
   * for `.npu-rep` so Problems/Explorer open one surface without a dispose-and-
   * reopen flash.
   */
  public static async attachTo(
    panel: vscode.WebviewPanel,
    context: vscode.ExtensionContext,
    filePath: string,
    hooks?: ProfilingReportPanelHooks,
  ): Promise<ProfilingReportPanel> {
    const existing = ProfilingReportPanel.openedFiles.get(filePath);

    if (existing && !existing.disposed) {
      if (existing.panel === panel) {
        return (await ProfilingReportPanel.reuseIfOpen(filePath, hooks))!;
      }

      // Legacy free-floating panel for the same file: drop it and host on the
      // custom-editor shell Problems just opened.
      existing.dispose();
    }

    const webRootUri = vscode.Uri.joinPath(context.extensionUri, 'out', 'web');
    const fileDirUri = vscode.Uri.file(path.dirname(filePath));

    panel.title = t('profilingReport.title');
    panel.webview.options = {
      enableScripts: true,
      localResourceRoots: [
        webRootUri,
        fileDirUri,
      ],
    };

    return ProfilingReportPanel.mount(panel, context, filePath, hooks);
  }

  private static async reuseIfOpen(
    filePath: string,
    hooks?: ProfilingReportPanelHooks,
  ): Promise<ProfilingReportPanel | undefined> {
    const existing = ProfilingReportPanel.openedFiles.get(filePath);

    if (!existing || existing.disposed) {
      return undefined;
    }

    if (hooks) {
      existing.hooks?.onHooksReplaced?.();
      existing.hooks = hooks;
    }

    // Already hosting this path: reveal only. Reloading would reset the
    // webview selectedOperatorId to the pack default and republish the wrong
    // Problems scope on multi-op tree/command reopen.
    existing.panel.reveal(vscode.ViewColumn.Active);

    return existing;
  }

  private static async mount(
    panel: vscode.WebviewPanel,
    context: vscode.ExtensionContext,
    filePath: string,
    hooks?: ProfilingReportPanelHooks,
  ): Promise<ProfilingReportPanel> {
    const instance = new ProfilingReportPanel(panel, context, hooks);

    try {
      await instance.initializeHtml();
    }
    catch (error) {
      instance.dispose();
      const detail = error instanceof Error ? error.message : String(error);

      await vscode.window.showErrorMessage(t('profilingReport.loadFailed', { error: detail }));

      return instance;
    }

    ProfilingReportPanel.openedFiles.set(filePath, instance);
    await instance.loadFile(filePath);

    return instance;
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }

    this.disposed = true;
    this.themeDisposable?.dispose();
    this.themeMessageDisposable?.dispose();
    this.viewStateDisposable?.dispose();
    this.panelDisposeDisposable?.dispose();
    this.themeDisposable = undefined;
    this.themeMessageDisposable = undefined;
    this.viewStateDisposable = undefined;
    this.panelDisposeDisposable = undefined;

    // 会话允许在后台继续（需求未要求关闭报告即停止分析），只停轮询；
    // 重开报告时由恢复逻辑对齐真实状态。
    this.stopCannbotPolling();

    this.hooks?.onDispose?.();
    this.panel.dispose();

    for (const [
      key,
      value,
    ] of ProfilingReportPanel.openedFiles) {
      if (value === this) {
        ProfilingReportPanel.openedFiles.delete(key);
        break;
      }
    }
  }

  /**
   * Forward the performance-hints publish state to the webview: the indicator
   * is only clickable while hints of this report are actually published in the
   * Problems view. Queued until the webview is ready, dropped after dispose.
   */
  public setPerformanceHintsPublished(published: boolean): void {
    if (this.disposed) {
      return;
    }

    if (!this.webviewReady) {
      this.pendingPublishedState = published;

      return;
    }

    void this.panel.webview.postMessage({
      command: 'performanceHintsPublishedChanged',
      published,
    });
  }

  private async initializeHtml(): Promise<void> {
    const distPath = path.join(this.context.extensionPath, 'out', 'web');
    const cspSource = this.panel.webview.cspSource;
    const devServerUrl = process.env.MSTT_DEV_SERVER_URL?.replace(/\/$/, '');
    // Hot Mode loads scripts/workers from the Vite origin; packaged builds use cspSource only.
    // `blob:` is required because the webview wraps the Sudu worker in a Blob URL —
    // `new Worker(vscode-webview://…)` is unreliable across VS Code webview hosts.
    const scriptSource = devServerUrl ? `${cspSource} ${devServerUrl}` : cspSource;
    const workerSource = `${scriptSource} blob:`;

    this.panel.webview.html = await HtmlTransformer.transformDistHtml(
      distPath,
      this.panel.webview,
      `panels/${VIEW_PROFILING_REPORT}`,
      {
        lang: normalizeContentLanguage(vscode.env.language),
        scriptSource,
        styleSource: cspSource,
        fontSource: cspSource,
        imageSource: cspSource,
        connectSource: scriptSource,
        workerSource,
      },
    );
    this.themeDisposable = registerWebviewThemeBridge(this.panel.webview);
  }

  /**
   * Same-origin Sudu worker URL for Source-tab Ascend C highlighting.
   * Packaged: `out/web/sudu/worker.js` via asWebviewUri. Hot Mode: Vite `/sudu/worker.js`.
   */
  private resolveSuduWorkerUrl(): string {
    const devServerUrl = process.env.MSTT_DEV_SERVER_URL?.replace(/\/$/, '');

    if (devServerUrl) {
      return `${devServerUrl}/sudu/worker.js`;
    }

    const workerUri = vscode.Uri.joinPath(
      this.context.extensionUri,
      'out',
      'web',
      'sudu',
      'worker.js',
    );

    return this.panel.webview.asWebviewUri(workerUri)
      .toString();
  }

  private async loadFile(filePath: string): Promise<void> {
    this.filePath = filePath;

    if (!fs.existsSync(filePath)) {
      const message = t('profilingReport.fileNotFound', { path: filePath });

      await vscode.window.showErrorMessage(message);
      await this.postLoadFailed(message);

      return;
    }

    if (!this.webviewReady) {
      this.pendingFilePath = filePath;

      return;
    }

    try {
      const fileUri = vscode.Uri.file(filePath);
      const webviewUri = this.panel.webview.asWebviewUri(fileUri);
      const collectedAt = fs.statSync(filePath).mtime.toISOString();

      await this.panel.webview.postMessage({
        command: 'loadProfilingReport',
        uri: webviewUri.toString(),
        fileName: path.basename(filePath),
        filePath,
        collectedAt,
        suduWorkerUrl: this.resolveSuduWorkerUrl(),
      });

      // 恢复本报告持久化的会话状态（查询一次真实状态并推送，running 则续跑轮询）。
      void this.restoreCannbotSessions();
    }
    catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      const message = t('profilingReport.loadFailed', { error: detail });

      await vscode.window.showErrorMessage(message);
      await this.postLoadFailed(message);
    }
  }

  /**
   * Forward the cannbot request payload to the cannbot plugin by invoking its
   * agent (resolves to a session id): payload 字段填入多行模板，首行为内置提示词（buildInPrompt）。
   * 调测专用隐藏配置 `op-devtools.profilingReport.cannbotPromptOverride` 有值时，
   * 内置提示词会被替换后再转发。
   * 成功后接住返回的 sessionId：持久化（每 scope 只留最新）、写内存态、
   * 推送 webview 并启动轮询——宿主是会话状态的唯一来源。
   */
  private async handleCannbotRequest(payload: unknown): Promise<void> {
    try {
      const effective = payload && typeof payload === 'object' && !Array.isArray(payload)
        ? payload as Record<string, unknown>
        : {};

      let buildInPrompt = CANNBOT_BUILD_IN_PROMPT;

      try {
        buildInPrompt = SettingsLoader.getCannbotPromptOverride() ?? CANNBOT_BUILD_IN_PROMPT;
      }
      catch {
        // 配置读取失败不影响正常转发（视为未配置）
      }

      // Simulation run dirs are named npusim_<ts> (new npusim flow) or
      // npu-emulate_<ts> (older reports) under opprof.
      const isSim = !!this.filePath && /npusim|npu-emulate/.test(this.filePath);

      const inputText = `${buildInPrompt}
报告路径：${toText(effective.report_path)}
报告名称：${toText(effective.report_name)}
报告章节：${toText(effective.scope)}
算子名称：${toText(effective.op_name)}
采集时间：${formatCollectedAt(effective.collected_at)}
isSim：${isSim}
`;

      const sessionId = await this.invokeCannworkAgent(inputText);
      const scope = toText(effective.scope);

      if (this.filePath && isCannbotScope(scope)) {
        this.cannbotSessions[scope] = {
          sessionId,
          status: 'running',
        };
        this.publishCannbotSessions();
        this.startCannbotPolling();
        // 持久化按内容哈希存，哈希计算涉及文件 IO，异步进行，不阻塞状态推送与轮询启动。
        void this.persistCannbotSession(scope, sessionId);
      }

      // "已发送"提示不 await：其 Promise 只在用户关闭通知时才 resolve，阻塞它会把
      // 状态推送/轮询/持久化全部卡在用户交互上（状态滞后到下一次操作才翻转）。
      void vscode.window.showInformationMessage(t('profilingReport.cannbotSent'));
    }
    catch (error) {
      await this.reportCannbotError(error, CANN_ASSIST_INVOKE_AGENT);
    }
  }

  private async invokeCannworkAgent(inputText: string): Promise<string> {
    await this.ensureCannworkActive();

    const result = await vscode.commands
      .executeCommand<CannworkInvokeAgentResult>(CANN_ASSIST_INVOKE_AGENT, inputText);

    if (result?.error) {
      throw new Error(result.error);
    }

    const sessionId = toText(result?.sessionId);

    if (!sessionId.trim()) {
      throw new Error(t('profilingReport.cannbotSessionMissing'));
    }

    return sessionId;
  }

  /** 确保已安装的 cannwork 处于激活态（其命令在激活后才注册）。 */
  private async ensureCannworkActive(): Promise<void> {
    const cannwork = vscode.extensions.getExtension(CANNWORK_EXTENSION_ID);

    if (cannwork && !cannwork.isActive) {
      await cannwork.activate();
    }
  }

  /** 统一处理登录提示、安装提示和其他调用错误。 */
  private async reportCannbotError(error: unknown, command: string): Promise<void> {
    const detail = error instanceof Error ? error.message : String(error);

    if (command === CANN_ASSIST_INVOKE_AGENT && detail.includes('未登录 CANNWork')) {
      await vscode.window.showWarningMessage(t('profilingReport.cannbotLoginRequired'));
    }
    else if (detail.includes(command) && detail.includes('not found')) {
      await vscode.window.showErrorMessage(t('profilingReport.cannbotNotInstalled'));
    }
    else {
      await vscode.window.showErrorMessage(t('profilingReport.cannbotFailed', { error: detail }));
    }
  }

  /** 全量推送当前会话状态（webview 一次性覆盖全部 scope）；未就绪先缓存，ready 后补发。 */
  private publishCannbotSessions(): void {
    const sessions: CannbotSessionPush[] = Object.entries(this.cannbotSessions)
      .map(([
        scope,
        session,
      ]) => ({
        scope: scope as CannbotScope,
        sessionId: session?.sessionId ?? '',
        status: session?.status ?? 'unknown',
      }));

    if (sessions.length === 0) {
      return;
    }

    if (!this.webviewReady) {
      this.pendingCannbotSessions = sessions;

      return;
    }

    void this.panel.webview.postMessage({
      command: 'cannbotSessionsChanged',
      sessions,
    });
  }

  private hasRunningCannbotSession(): boolean {
    return Object.values(this.cannbotSessions)
      .some((session) => session?.status === 'running');
  }

  /** 查询会话状态：命令未注册/异常/返回非法值一律按 unknown（不弹错误框）。 */
  private async queryCannbotSessionStatus(sessionId: string): Promise<CannbotSessionStatus> {
    try {
      const result = await vscode.commands
        .executeCommand<{ status?: unknown }>(CANN_ASSIST_GET_SESSION_STATUS, sessionId);
      const status = toText(result?.status);

      return isCannbotSessionStatus(status) ? status : 'unknown';
    }
    catch {
      return 'unknown';
    }
  }

  /** 仅当存在 running 态 scope 时启动轮询；已在跑则不重复启动。 */
  private startCannbotPolling(): void {
    if (this.cannbotPollTimer || !this.hasRunningCannbotSession()) {
      return;
    }

    this.cannbotPollTimer = setInterval(() => {
      void this.pollCannbotSessionsOnce();
    }, CANNBOT_POLL_INTERVAL_MS);
  }

  private stopCannbotPolling(): void {
    if (!this.cannbotPollTimer) {
      return;
    }

    clearInterval(this.cannbotPollTimer);
    this.cannbotPollTimer = undefined;
  }

  /** 一轮轮询：并发查询所有 running scope；状态翻转即推送；全部结束停表。 */
  private async pollCannbotSessionsOnce(): Promise<void> {
    const running = Object.entries(this.cannbotSessions)
      .filter((entry): entry is [CannbotScope, CannbotSessionEntry] => entry[1]?.status === 'running');

    if (running.length === 0) {
      this.stopCannbotPolling();

      return;
    }

    await Promise.all(running.map(async ([
      scope,
      session,
    ]) => {
      const status = await this.queryCannbotSessionStatus(session.sessionId);

      if (status !== 'running') {
        this.cannbotSessions[scope] = {
          sessionId: session.sessionId,
          status,
        };
      }
    }));

    this.publishCannbotSessions();

    if (!this.hasRunningCannbotSession()) {
      this.stopCannbotPolling();
    }
  }

  /**
   * 报告加载后恢复会话状态：计算内容哈希 → 读持久化映射 → 并发查询一次真实状态 → 推送；
   * 存在 running 则续跑轮询。无持久化记录时不推送（webview 保持 idle）。
   * 哈希即 key：报告被移动/改名仍能恢复；内容已变则视为无记录。
   */
  private async restoreCannbotSessions(): Promise<void> {
    if (!this.filePath) {
      return;
    }

    this.cannbotSessions = {};
    this.stopCannbotPolling();

    const reportHash = await computeReportHash(this.filePath);

    this.reportHash = reportHash;

    const stored = reportHash ? loadReportSessions(reportHash) : {};
    const restored: Partial<Record<CannbotScope, CannbotSessionEntry>> = {};

    await Promise.all(Object.entries(stored)
      .map(async ([
        scope,
        sessionId,
      ]) => {
        if (!sessionId || !isCannbotScope(scope)) {
          return;
        }

        const status = await this.queryCannbotSessionStatus(sessionId);

        restored[scope] = {
          sessionId,
          status,
        };
      }));

    if (Object.keys(restored).length === 0) {
      return;
    }

    this.cannbotSessions = restored;
    this.publishCannbotSessions();

    if (this.hasRunningCannbotSession()) {
      this.startCannbotPolling();
    }
  }

  /**
   * 异步持久化某 scope 最新会话 id（按内容哈希存）。哈希计算涉及文件 IO，
   * 失败静默跳过：持久化是尽力而为，不影响会话进行与轮询。
   */
  private async persistCannbotSession(scope: CannbotScope, sessionId: string): Promise<void> {
    if (!this.filePath) {
      return;
    }

    try {
      const reportHash = this.reportHash ?? await computeReportHash(this.filePath);

      this.reportHash = reportHash;

      if (reportHash) {
        saveSessionId(reportHash, scope, sessionId);
      }
    }
    catch {
      // 文件读取失败等场景：跳过本次持久化
    }
  }

  /** 点击"正在分析"：停止该 scope 会话 → 立即查一次状态并推送。 */
  private async handleCannbotStop(scope: unknown): Promise<void> {
    const key = toText(scope);

    if (!isCannbotScope(key)) {
      return;
    }

    const session = this.cannbotSessions[key];

    if (!session) {
      return;
    }

    try {
      await this.ensureCannworkActive();
      await vscode.commands.executeCommand(CANN_ASSIST_STOP_SESSION, session.sessionId);

      const status = await this.queryCannbotSessionStatus(session.sessionId);

      this.cannbotSessions[key] = {
        sessionId: session.sessionId,
        status,
      };
      this.publishCannbotSessions();

      if (!this.hasRunningCannbotSession()) {
        this.stopCannbotPolling();
      }
    }
    catch (error) {
      await this.reportCannbotError(error, CANN_ASSIST_STOP_SESSION);
    }
  }

  /** 引用会话：调用 cannwork 添加引用 api；api 未就绪，先以日志占位。 */
  private handleCannbotReference(scope: unknown): void {
    // TODO: cannwork 添加引用 api 就绪后在此调用
    console.log(`[cannbot] add reference, scope=${String(scope)}`);
  }

  /** 查看会话：cannwork 对应 api 未就绪，先以日志占位。 */
  private handleCannbotView(scope: unknown): void {
    // TODO: cannwork 查看会话 api 就绪后在此实现
    console.log(`[cannbot] view todo, scope=${String(scope)}`);
  }

  /**
   * 执行优化：payload 字段（报告路径/算子名称）填入多行模板，首行为内置提示词，
   * 激活 cannwork 后发起优化会话。
   */
  private async handlePerformOptimization(payload: unknown): Promise<void> {
    try {
      const effective = payload && typeof payload === 'object' && !Array.isArray(payload)
        ? payload as Record<string, unknown>
        : {};

      const inputText = `${CANNBOT_OPTIMIZE_PROMPT}
报告路径：${toText(effective.report_path)}
算子名称：${toText(effective.op_name)}
`;

      await this.invokeCannworkAgent(inputText);
    }
    catch (error) {
      await this.reportCannbotError(error, CANN_ASSIST_INVOKE_AGENT);
    }
  }

  /** 打开CANNWork：激活后清空输入框（不自动发送），唤起其聊天面板。 */
  private async handleOpenCannwork(): Promise<void> {
    try {
      await this.ensureCannworkActive();
      await vscode.commands.executeCommand(CANN_ASSIST_SET_INPUT_TEXT, '', { autoSend: false });
    }
    catch (error) {
      await this.reportCannbotError(error, CANN_ASSIST_SET_INPUT_TEXT);
    }
  }

  private async postLoadFailed(error: string): Promise<void> {
    if (!this.webviewReady) {
      return;
    }

    await this.panel.webview.postMessage({
      command: 'loadProfilingReportFailed',
      error,
    });
  }

  /**
   * Host side of profiling-report `resolveSourceFile` ([issue #175](https://github.com/IdeFrontend/profiling-report/issues/175)):
   * fill missing Ascend C embeds via `workspace.fs` under workspace folders + the report directory.
   * Misses stay silent (placeholder only); tried paths are logged for support.
   */
  private async handleResolveSourceFile(message: {
    requestId?: unknown;
    fileName?: unknown;
    basename?: unknown;
  }): Promise<void> {
    const requestId = typeof message.requestId === 'string' ? message.requestId : '';
    // Snapshot before await — a concurrent open must not widen/narrow the allowlist mid-resolve.
    const reportPath = this.filePath;

    if (!requestId || this.disposed) {
      return;
    }

    let text: string | null = null;

    try {
      if (!reportPath) {
        text = null;
      }
      else {
        text = await resolveProfilingSourceFile(
          {
            fileName: typeof message.fileName === 'string' ? message.fileName : '',
            basename: typeof message.basename === 'string' ? message.basename : '',
          },
          { reportPath },
        );
      }
    }
    catch {
      text = null;
    }

    if (this.disposed) {
      return;
    }

    await this.panel.webview.postMessage({
      command: 'resolveSourceFileResult',
      requestId,
      text,
    });
  }

  /**
   * Host side of profiling-report `pickSourceWorkspace`: open a folder dialog,
   * read the requested basenames, and reply with `{ path, text }` files.
   * Cancels and failures both reply `null`.
   */
  private async handlePickSourceWorkspace(message: {
    requestId?: unknown;
    requests?: unknown;
  }): Promise<void> {
    const requestId = typeof message.requestId === 'string' ? message.requestId : '';

    if (!requestId || this.disposed) {
      return;
    }

    let files: { path: string;
      text: string }[] | null = null;

    try {
      const requests = Array.isArray(message.requests) ? message.requests.slice(0, 2000) : [];
      const requested = requests
        .filter((entry): entry is { basename: string } => !!entry
          && typeof entry === 'object'
          && typeof (entry as { basename?: unknown }).basename === 'string')
        .map((entry) => entry.basename);
      const pick = await pickSourceWorkspace(requested);

      files = pick ? pick.files : null;
    }
    catch {
      files = null;
    }

    if (this.disposed) {
      return;
    }

    await this.panel.webview.postMessage({
      command: 'pickSourceWorkspaceResult',
      requestId,
      files,
    });
  }
}
