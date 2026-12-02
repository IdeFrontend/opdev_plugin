/**
 * Copyright (c) 2025 Huawei Technologies Co., Ltd.
 * This program is free software, you can redistribute it and/or modify it under the terms and conditions of
 * CANN Open Software License Agreement Version 2.0 (the "License").
 * Please refer to the License for details. You may not use this file except in compliance with the License.
 * THIS SOFTWARE IS PROVIDED ON AN "AS IS" BASIS, WITHOUT WARRANTIES OF ANY KIND, EITHER EXPRESS OR IMPLIED,
 * INCLUDING BUT NOT LIMITED TO NON-INFRINGEMENT, MERCHANTABILITY, OR FITNESS FOR A PARTICULAR PURPOSE.
 * See LICENSE in the root of the software repository for the full text of the License.
 */
const mockTransformDistHtml = jest.fn(async () => '<html>profiling</html>');
const mockRegisterThemeBridge = jest.fn(() => ({ dispose: jest.fn() }));
const mockHandleThemeRequest = jest.fn(() => false);
const mockCreateWebviewPanel = jest.fn();
const mockShowErrorMessage = jest.fn();
const mockShowInformationMessage = jest.fn();
const mockShowWarningMessage = jest.fn();
const mockShowOpenDialog = jest.fn();
const mockExecuteCommand = jest.fn();
const mockGetExtension = jest.fn();

jest.mock('i18next', () => ({ t: (key: string, opts?: Record<string, string>) => (opts ? `${key}:${JSON.stringify(opts)}` : key) }));

jest.mock('@plugin/class/html-transformer', () => ({ HtmlTransformer: { transformDistHtml: mockTransformDistHtml } }));

jest.mock('@plugin/core/view/webview-theme', () => ({
  registerWebviewThemeBridge: mockRegisterThemeBridge,
  handleThemeRequest: mockHandleThemeRequest,
}));

jest.mock('@plugin/service/settings-loader', () => ({ SettingsLoader: { getCannbotPromptOverride: jest.fn() } }));

const mockResolveProfilingSourceFile = jest.fn(async () => null as string | null);

jest.mock('@plugin/helpers/resolve-profiling-source-file', () => ({ resolveProfilingSourceFile: (...args: unknown[]) => mockResolveProfilingSourceFile(...args) }));

jest.mock('vscode', () => {
  const pathModule = jest.requireActual<typeof import('path')>('path');
  const fsPromises = jest.requireActual<typeof import('node:fs/promises')>('node:fs/promises');

  return {
    env: { language: 'en' },
    ViewColumn: { Active: 1 },
    FileType: {
      File: 1,
      Directory: 2,
    },
    Uri: {
      file: (fsPath: string) => ({
        fsPath,
        toString: () => `file://${fsPath}`,
      }),
      joinPath: (base: { fsPath: string }, ...segments: string[]) => ({ fsPath: pathModule.join(base.fsPath, ...segments) }),
    },
    RelativePattern: jest.fn(function RelativePattern(
      this: { base: unknown;
        pattern: string },
      base: unknown,
      pattern: string,
    ) {
      this.base = base;
      this.pattern = pattern;
    }),
    window: {
      createWebviewPanel: mockCreateWebviewPanel,
      showErrorMessage: mockShowErrorMessage,
      showInformationMessage: mockShowInformationMessage,
      showWarningMessage: mockShowWarningMessage,
      showOpenDialog: mockShowOpenDialog,
    },
    commands: { executeCommand: mockExecuteCommand },
    extensions: { getExtension: mockGetExtension },
    workspace: {
      workspaceFolders: undefined,
      fs: {
        stat: async (uri: { fsPath: string }) => {
          const stat = await fsPromises.stat(uri.fsPath);

          return {
            type: stat.isDirectory() ? 2 : 1,
            size: stat.size,
            ctime: 0,
            mtime: 0,
          };
        },
        readFile: async (uri: { fsPath: string }): Promise<Uint8Array> =>
          new Uint8Array(await fsPromises.readFile(uri.fsPath)),
        readDirectory: async (uri: { fsPath: string }): Promise<Array<[string, number]>> => {
          const entries = await fsPromises.readdir(uri.fsPath, { withFileTypes: true });

          return entries.map((entry) => [
            entry.name,
            entry.isDirectory() ? 2 : 1,
          ]);
        },
      },
      findFiles: jest.fn(async () => []),
    },
  };
}, { virtual: true });

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';

import {
  computeReportHash,
  saveSessionId,
} from '@plugin/class/cannbot-session-store';
import { PermanentStorage } from '@plugin/class/permanent-storage';
import { ProfilingReportPanel } from '@plugin/class/profiling-report-panel';
import { COMMAND_SHOW_PERFORMANCE_HINTS } from '@plugin/constants';
import { SettingsLoader } from '@plugin/service/settings-loader';

type FakeDisposable = {
  dispose: jest.Mock;
};

type FakeWebview = {
  cspSource: string;
  html: string;
  postMessage: jest.Mock;
  asWebviewUri: jest.Mock;
  onDidReceiveMessage: jest.Mock;
  receivers: Set<(message: unknown)=> void>;
};

type FakePanel = {
  webview: FakeWebview;
  active: boolean;
  reveal: jest.Mock;
  dispose: jest.Mock;
  onDidDispose: jest.Mock;
  onDidChangeViewState: jest.Mock;
  disposeCallback?: ()=> void;
  viewStateCallback?: ()=> void;
};

describe('ProfilingReportPanel', () => {
  let root: string;
  let filePath: string;
  let context: vscode.ExtensionContext;
  let panels: FakePanel[];
  let storedData: Record<string, unknown>;

  // 每个用例的文件内容唯一：持久化 key 是内容哈希，内容相同会让上一用例
  // 残留的异步写入命中本用例的 key（fire-and-forget 链跨用例落地）。
  let reportCounter = 0;

  beforeEach(() => {
    jest.clearAllMocks();
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'mstt-pr-panel-'));
    filePath = path.join(root, 'sample.rep');
    fs.writeFileSync(filePath, `rep-bytes-${++reportCounter}`);
    context = {
      extensionPath: root,
      extensionUri: { fsPath: root },
    } as vscode.ExtensionContext;
    panels = [];
    storedData = {};
    PermanentStorage.setInstance({
      globalState: {
        get: (key: string, defaultValue?: unknown) => (Object.prototype.hasOwnProperty.call(storedData, key)
          ? storedData[key]
          : defaultValue),
        update: async (key: string, value: unknown) => {
          if (value === undefined) {
            delete storedData[key];
          }
          else {
            storedData[key] = value;
          }
        },
      },
    } as unknown as vscode.ExtensionContext);
    mockShowErrorMessage.mockResolvedValue(undefined);
    mockShowInformationMessage.mockResolvedValue(undefined);
    mockExecuteCommand.mockResolvedValue({ sessionId: 'session-1' });
    mockGetExtension.mockReturnValue(undefined);
    mockTransformDistHtml.mockResolvedValue('<html>profiling</html>');
    mockCreateWebviewPanel.mockImplementation((_type, _title, _column, options) => {
      const webview = createWebview();
      const panel = {
        webview,
        active: true,
        reveal: jest.fn(),
        dispose: jest.fn(() => {
          panel.disposeCallback?.();
        }),
        onDidDispose: jest.fn((callback: ()=> void) => {
          panel.disposeCallback = callback;

          return { dispose: jest.fn() } as FakeDisposable;
        }),
        onDidChangeViewState: jest.fn((callback: ()=> void) => {
          panel.viewStateCallback = callback;

          return { dispose: jest.fn() } as FakeDisposable;
        }),
        options,
      } as FakePanel & { options: unknown };

      panels.push(panel);

      return panel;
    });
  });

  afterEach(async () => {
    // 先冲掉 fire-and-forget 的异步链（restore/保存写回），再销毁面板与临时目录。
    await flushAsyncActions();
    panels.forEach((panel) => panel.dispose());
    fs.rmSync(root, {
      recursive: true,
      force: true,
    });
  });

  function createWebview(): FakeWebview {
    const receivers = new Set<(message: unknown)=> void>();

    return {
      cspSource: 'vscode-webview://test',
      html: '',
      postMessage: jest.fn(async () => true),
      asWebviewUri: jest.fn((uri: { fsPath: string }) => ({
        fsPath: uri.fsPath,
        toString: () => `webview://${uri.fsPath}`,
      })),
      receivers,
      onDidReceiveMessage: jest.fn((callback: (message: unknown)=> void) => {
        receivers.add(callback);

        return { dispose: jest.fn(() => receivers.delete(callback)) };
      }),
    };
  }

  function emitReady(panel: FakePanel): void {
    emitMessage(panel, { command: 'profilingReportReady' });
  }

  function emitMessage(panel: FakePanel, message: unknown): void {
    for (const receiver of panel.webview.receivers) {
      receiver(message);
    }
  }

  async function flushAsyncActions(): Promise<void> {
    // 流式哈希的文件 IO 走 libuv 线程池，就绪晚于微任务链。用大量轮次
    // setImmediate 自旋（每轮都会经过事件循环 poll 阶段，且 setImmediate
    // 已在 fake timers 用例的 doNotFake 中排除），确保 IO 回调全部落地。
    // 不用 Date/hrtime 计时：fake timers 会伪造它们导致计时失真。
    for (let i = 0; i < 3000; i++) {
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
  }

  function formatLocalDateTime(iso: string): string {
    const date = new Date(iso);
    const pad = (n: number) => String(n)
      .padStart(2, '0');

    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} `
      + `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  }

  it('posts asWebviewUri after ready handshake instead of base64 payload', async () => {
    await ProfilingReportPanel.createOrShow(context, filePath);

    const panel = panels[0]!;

    expect(panel.webview.postMessage).not.toHaveBeenCalled();

    emitReady(panel);
    await Promise.resolve();

    expect(panel.webview.asWebviewUri)
      .toHaveBeenCalled();
    expect(panel.webview.postMessage)
      .toHaveBeenCalledWith({
        command: 'loadProfilingReport',
        uri: `webview://${filePath}`,
        fileName: 'sample.rep',
        filePath,
        collectedAt: expect.any(String),
        suduWorkerUrl: `webview://${path.join(root, 'out', 'web', 'sudu', 'worker.js')}`,
      });
    expect(JSON.stringify(panel.webview.postMessage.mock.calls)).not.toContain('base64');
  });

  it('injects worker-src (with blob:) into the profiling-report CSP for the Sudu worker', async () => {
    await ProfilingReportPanel.createOrShow(context, filePath);

    expect(mockTransformDistHtml)
      .toHaveBeenCalledWith(
        expect.any(String),
        expect.anything(),
        expect.stringContaining('profiling-report'),
        expect.objectContaining({
          workerSource: 'vscode-webview://test blob:',
          scriptSource: 'vscode-webview://test',
        }),
      );
  });

  it('includes the report absolute path and mtime as collectedAt in the load message', async () => {
    await ProfilingReportPanel.createOrShow(context, filePath);
    emitReady(panels[0]!);
    await Promise.resolve();

    const message = panels[0]!.webview.postMessage.mock.calls[0]![0] as {
      filePath: string;
      collectedAt: string;
    };

    expect(message.filePath)
      .toBe(filePath);
    expect(message.collectedAt)
      .toBe(fs.statSync(filePath).mtime.toISOString());
  });

  it('forwards cannbotRequest payload to the cann-assist input command', async () => {
    await ProfilingReportPanel.createOrShow(context, filePath);

    const panel = panels[0]!;
    const payload = {
      version: '1.0',
      scope: 'compute',
      report_name: 'sample.rep',
      report_id: 'sample.rep',
      report_path: filePath,
      op_name: 'Add',
      collected_at: '2026-08-13T09:41:00Z',
      data: { pipeOccupancy: [] },
      prompt: 'prompt-text',
    };

    for (const receiver of panel.webview.receivers) {
      receiver({
        command: 'cannbotRequest',
        payload,
      });
    }

    await flushAsyncActions();

    expect(mockExecuteCommand)
      .toHaveBeenCalledTimes(1);
    expect(mockExecuteCommand)
      .toHaveBeenCalledWith(
        'cannwork.invokeAgent',
        '调用技能 tool-perf-analysis 分析下方报告，按其流程与固定框架输出。\n'
        + `报告路径：${filePath}\n`
        + '报告名称：sample.rep\n'
        + '报告章节：compute\n'
        + '算子名称：Add\n'
        + `采集时间：${formatLocalDateTime('2026-08-13T09:41:00Z')}\n`
        + 'isSim：false\n',
      );
    expect(mockShowInformationMessage)
      .toHaveBeenCalledWith('profilingReport.cannbotSent');
    expect(mockShowErrorMessage).not.toHaveBeenCalled();
  });

  it('activates an installed but inactive CANNWork before forwarding the cannbot request', async () => {
    const mockActivate = jest.fn()
      .mockResolvedValue(undefined);

    mockGetExtension.mockReturnValue({
      isActive: false,
      activate: mockActivate,
    });

    await ProfilingReportPanel.createOrShow(context, filePath);

    const panel = panels[0]!;
    const payload = {
      version: '1.0',
      scope: 'summary',
      report_name: 'sample.rep',
      report_id: 'sample.rep',
      report_path: filePath,
      op_name: 'Add',
      collected_at: '2026-08-13T09:41:00Z',
      data: {},
      prompt: 'prompt-text',
    };

    for (const receiver of panel.webview.receivers) {
      receiver({
        command: 'cannbotRequest',
        payload,
      });
    }

    await flushAsyncActions();

    expect(mockGetExtension)
      .toHaveBeenCalledWith('cann-pub.cannbot-toolkit');
    expect(mockActivate)
      .toHaveBeenCalledTimes(1);
    expect(mockExecuteCommand)
      .toHaveBeenCalledWith('cannwork.invokeAgent', expect.any(String));
    expect(mockShowInformationMessage)
      .toHaveBeenCalledWith('profilingReport.cannbotSent');
    expect(mockShowErrorMessage).not.toHaveBeenCalled();
  });

  it('marks isSim true when the report path contains an npusim run directory', async () => {
    const simDir = path.join(root, 'opprof', `npusim_${Date.now()}`);
    const simFilePath = path.join(simDir, 'result.npu-rep');

    fs.mkdirSync(simDir, { recursive: true });
    fs.writeFileSync(simFilePath, 'rep-bytes');

    await ProfilingReportPanel.createOrShow(context, simFilePath);

    const panel = panels[0]!;
    const payload = {
      version: '1.0',
      scope: 'compute',
      report_name: 'result.npu-rep',
      report_id: 'result.npu-rep',
      report_path: simFilePath,
      op_name: 'Add',
      collected_at: '2026-08-13T09:41:00Z',
      data: { pipeOccupancy: [] },
      prompt: 'prompt-text',
    };

    for (const receiver of panel.webview.receivers) {
      receiver({
        command: 'cannbotRequest',
        payload,
      });
    }

    await flushAsyncActions();

    expect(mockExecuteCommand)
      .toHaveBeenCalledWith(
        'cannwork.invokeAgent',
        expect.stringContaining('isSim：true\n'),
      );
  });

  it('marks isSim true for legacy npu-emulate run directories too', async () => {
    const simDir = path.join(root, 'opprof', `npu-emulate_${Date.now()}`);
    const simFilePath = path.join(simDir, 'result.npu-rep');

    fs.mkdirSync(simDir, { recursive: true });
    fs.writeFileSync(simFilePath, 'rep-bytes');

    await ProfilingReportPanel.createOrShow(context, simFilePath);

    const panel = panels[0]!;
    const payload = {
      version: '1.0',
      scope: 'compute',
      report_name: 'result.npu-rep',
      report_id: 'result.npu-rep',
      report_path: simFilePath,
      op_name: 'Add',
      collected_at: '2026-08-13T09:41:00Z',
      data: { pipeOccupancy: [] },
      prompt: 'prompt-text',
    };

    for (const receiver of panel.webview.receivers) {
      receiver({
        command: 'cannbotRequest',
        payload,
      });
    }

    await flushAsyncActions();

    expect(mockExecuteCommand)
      .toHaveBeenCalledWith(
        'cannwork.invokeAgent',
        expect.stringContaining('isSim：true\n'),
      );
  });

  it('replaces the built-in prompt line when the hidden cannbot prompt override setting is set', async () => {
    (SettingsLoader.getCannbotPromptOverride as jest.Mock).mockReturnValueOnce('override-prompt');

    await ProfilingReportPanel.createOrShow(context, filePath);

    const panel = panels[0]!;
    const payload = {
      version: '1.0',
      scope: 'summary',
      report_name: 'sample.rep',
      report_id: 'sample.rep',
      report_path: filePath,
      op_name: 'Add',
      collected_at: '2026-08-13T09:41:00Z',
      data: { summary: {} },
      prompt: 'prompt-text',
    };

    for (const receiver of panel.webview.receivers) {
      receiver({
        command: 'cannbotRequest',
        payload,
      });
    }

    await flushAsyncActions();

    expect(mockExecuteCommand)
      .toHaveBeenCalledWith(
        'cannwork.invokeAgent',
        'override-prompt\n'
        + `报告路径：${filePath}\n`
        + '报告名称：sample.rep\n'
        + '报告章节：summary\n'
        + '算子名称：Add\n'
        + `采集时间：${formatLocalDateTime('2026-08-13T09:41:00Z')}\n`
        + 'isSim：false\n',
      );
    expect(mockShowInformationMessage)
      .toHaveBeenCalledWith('profilingReport.cannbotSent');
  });

  it('keeps empty template lines when the payload has no meta fields', async () => {
    (SettingsLoader.getCannbotPromptOverride as jest.Mock).mockReturnValueOnce('override-prompt');

    await ProfilingReportPanel.createOrShow(context, filePath);

    const panel = panels[0]!;

    for (const receiver of panel.webview.receivers) {
      receiver({
        command: 'cannbotRequest',
        payload: { scope: 'summary' },
      });
    }

    await flushAsyncActions();

    expect(mockExecuteCommand)
      .toHaveBeenCalledWith(
        'cannwork.invokeAgent',
        'override-prompt\n'
        + '报告路径：\n'
        + '报告名称：\n'
        + '报告章节：summary\n'
        + '算子名称：\n'
        + '采集时间：\n'
        + 'isSim：false\n',
      );
  });

  it('shows an install prompt when the cann-assist command is not found (plugin missing)', async () => {
    mockExecuteCommand.mockRejectedValueOnce(new Error("command 'cannwork.invokeAgent' not found"));

    await ProfilingReportPanel.createOrShow(context, filePath);

    const panel = panels[0]!;

    for (const receiver of panel.webview.receivers) {
      receiver({
        command: 'cannbotRequest',
        payload: { scope: 'summary' },
      });
    }

    await flushAsyncActions();

    expect(mockExecuteCommand)
      .toHaveBeenCalledWith(
        'cannwork.invokeAgent',
        expect.any(String),
      );
    expect(mockShowErrorMessage)
      .toHaveBeenCalledWith('profilingReport.cannbotNotInstalled');
    expect(mockShowInformationMessage).not.toHaveBeenCalled();
  });

  it('shows the raw error message when the cann-assist command fails for another reason', async () => {
    mockExecuteCommand.mockRejectedValueOnce(new Error('network down'));

    await ProfilingReportPanel.createOrShow(context, filePath);

    const panel = panels[0]!;

    for (const receiver of panel.webview.receivers) {
      receiver({
        command: 'cannbotRequest',
        payload: { scope: 'summary' },
      });
    }

    await flushAsyncActions();

    expect(mockShowErrorMessage)
      .toHaveBeenCalledWith(`profilingReport.cannbotFailed:${JSON.stringify({ error: 'network down' })}`);
    expect(mockShowInformationMessage).not.toHaveBeenCalled();
  });

  it.each([
    'cannbotRequest',
    'performOptimization',
  ])('prompts the user to sign in when %s returns a login error', async (command) => {
    mockExecuteCommand.mockResolvedValueOnce({
      sessionId: null,
      error: '未登录 CANNWork，请先登录后再调用外部 Agent',
    });
    await ProfilingReportPanel.createOrShow(context, filePath);

    const panel = panels[0]!;

    emitReady(panel);
    await flushAsyncActions();
    panel.webview.postMessage.mockClear();

    emitMessage(panel, {
      command,
      payload: { scope: 'summary' },
    });
    await flushAsyncActions();

    expect(mockShowWarningMessage)
      .toHaveBeenCalledWith('profilingReport.cannbotLoginRequired');
    expect(mockShowInformationMessage).not.toHaveBeenCalled();
    expect(mockShowErrorMessage).not.toHaveBeenCalled();
    expect(panel.webview.postMessage).not.toHaveBeenCalledWith(expect.objectContaining({ command: 'cannbotSessionsChanged' }));
    expect(storedData['profilingReport.cannbotSessions.v2'])
      .toBeUndefined();
  });

  it.each([
    [
      'an error',
      {
        sessionId: null,
        error: 'service unavailable',
      },
      'service unavailable',
    ],
    [
      'a missing session ID',
      { sessionId: null },
      'profilingReport.cannbotSessionMissing',
    ],
  ])('does not confirm delivery when invokeAgent returns %s', async (_description, result, error) => {
    mockExecuteCommand.mockResolvedValueOnce(result);
    await ProfilingReportPanel.createOrShow(context, filePath);

    emitMessage(panels[0]!, {
      command: 'cannbotRequest',
      payload: { scope: 'summary' },
    });
    await flushAsyncActions();

    expect(mockShowErrorMessage)
      .toHaveBeenCalledWith(`profilingReport.cannbotFailed:${JSON.stringify({ error })}`);
    expect(mockShowInformationMessage).not.toHaveBeenCalled();
  });

  it('captures the sessionId and pushes the running session state to the webview', async () => {
    await ProfilingReportPanel.createOrShow(context, filePath);

    const panel = panels[0]!;

    emitReady(panel);
    await flushAsyncActions();
    panel.webview.postMessage.mockClear();

    emitMessage(panel, {
      command: 'cannbotRequest',
      payload: { scope: 'summary' },
    });
    await flushAsyncActions();

    expect(mockExecuteCommand)
      .toHaveBeenCalledWith('cannwork.invokeAgent', expect.any(String));
    expect(panel.webview.postMessage)
      .toHaveBeenCalledWith({
        command: 'cannbotSessionsChanged',
        sessions: [
          {
            scope: 'summary',
            sessionId: 'session-1',
            status: 'running',
          },
        ],
      });
    expect(storedData['profilingReport.cannbotSessions.v2'])
      .toEqual({
        [await computeReportHash(filePath)]: {
          sessions: { summary: 'session-1' },
          lastUsedAt: expect.any(String),
        },
      });
  });

  it('accepts the roofline scope and tracks its session like the other scopes', async () => {
    await ProfilingReportPanel.createOrShow(context, filePath);

    const panel = panels[0]!;

    emitReady(panel);
    await flushAsyncActions();
    panel.webview.postMessage.mockClear();

    emitMessage(panel, {
      command: 'cannbotRequest',
      payload: { scope: 'roofline' },
    });
    await flushAsyncActions();

    expect(panel.webview.postMessage)
      .toHaveBeenCalledWith({
        command: 'cannbotSessionsChanged',
        sessions: [
          {
            scope: 'roofline',
            sessionId: 'session-1',
            status: 'running',
          },
        ],
      });
    expect(storedData['profilingReport.cannbotSessions.v2'])
      .toEqual({
        [await computeReportHash(filePath)]: {
          sessions: { roofline: 'session-1' },
          lastUsedAt: expect.any(String),
        },
      });
  });

  it('pushes the running state without waiting for the sent-toast to be dismissed', async () => {
    // 真实 VS Code 里 showInformationMessage 的 Promise 要等用户关闭通知才 resolve；
    // 曾经代码 await 它，状态推送/轮询/持久化被卡在用户交互上（状态滞后一次点击才翻转）。
    mockShowInformationMessage.mockReturnValueOnce(new Promise<undefined>(() => {}));

    await ProfilingReportPanel.createOrShow(context, filePath);

    const panel = panels[0]!;

    emitReady(panel);
    await flushAsyncActions();
    panel.webview.postMessage.mockClear();

    emitMessage(panel, {
      command: 'cannbotRequest',
      payload: { scope: 'compute' },
    });
    await flushAsyncActions();

    expect(mockShowInformationMessage)
      .toHaveBeenCalledWith('profilingReport.cannbotSent');
    expect(panel.webview.postMessage)
      .toHaveBeenCalledWith({
        command: 'cannbotSessionsChanged',
        sessions: [
          {
            scope: 'compute',
            sessionId: 'session-1',
            status: 'running',
          },
        ],
      });
  });

  it('keeps only the latest sessionId per scope in persistent storage', async () => {
    await ProfilingReportPanel.createOrShow(context, filePath);

    const panel = panels[0]!;

    emitReady(panel);
    await flushAsyncActions();

    mockExecuteCommand.mockResolvedValueOnce({ sessionId: 'old-session' });
    emitMessage(panel, {
      command: 'cannbotRequest',
      payload: { scope: 'compute' },
    });
    await flushAsyncActions();
    emitMessage(panel, {
      command: 'cannbotRequest',
      payload: { scope: 'compute' },
    });
    await flushAsyncActions();

    expect(storedData['profilingReport.cannbotSessions.v2'])
      .toEqual({
        [await computeReportHash(filePath)]: {
          sessions: { compute: 'session-1' },
          lastUsedAt: expect.any(String),
        },
      });
  });

  it('polls running sessions every 3s and stops once all settle', async () => {
    // hrtime 不 fake：flushAsyncActions 用它计时等待真实 IO，fake 掉会死循环。
    jest.useFakeTimers({
      doNotFake: [
        'setImmediate',
        'hrtime',
      ],
    });

    try {
      mockExecuteCommand.mockImplementation(async (command: string) => {
        if (command === 'cannwork.getSessionStatus') {
          return { status: 'completed' };
        }

        return { sessionId: 'session-1' };
      });

      await ProfilingReportPanel.createOrShow(context, filePath);

      const panel = panels[0]!;

      emitReady(panel);
      await flushAsyncActions();

      emitMessage(panel, {
        command: 'cannbotRequest',
        payload: { scope: 'summary' },
      });
      await flushAsyncActions();

      expect(mockExecuteCommand)
        .not.toHaveBeenCalledWith('cannwork.getSessionStatus', expect.any(String));

      panel.webview.postMessage.mockClear();
      mockExecuteCommand.mockClear();
      await jest.advanceTimersByTimeAsync(3000);

      expect(mockExecuteCommand)
        .toHaveBeenCalledWith('cannwork.getSessionStatus', 'session-1');
      expect(panel.webview.postMessage)
        .toHaveBeenCalledWith({
          command: 'cannbotSessionsChanged',
          sessions: [
            {
              scope: 'summary',
              sessionId: 'session-1',
              status: 'completed',
            },
          ],
        });

      mockExecuteCommand.mockClear();
      await jest.advanceTimersByTimeAsync(6000);

      expect(mockExecuteCommand)
        .not.toHaveBeenCalledWith('cannwork.getSessionStatus', expect.any(String));
    }
    finally {
      jest.useRealTimers();
    }
  });

  it('stops the running session with the captured sessionId on cannbotStop', async () => {
    await ProfilingReportPanel.createOrShow(context, filePath);

    const panel = panels[0]!;

    emitReady(panel);
    await flushAsyncActions();

    emitMessage(panel, {
      command: 'cannbotRequest',
      payload: { scope: 'compute' },
    });
    await flushAsyncActions();

    mockExecuteCommand.mockClear();
    emitMessage(panel, {
      command: 'cannbotStop',
      scope: 'compute',
    });
    await flushAsyncActions();

    expect(mockExecuteCommand)
      .toHaveBeenCalledWith('cannwork.stopSession', 'session-1');
    expect(panel.webview.postMessage)
      .toHaveBeenCalledWith({
        command: 'cannbotSessionsChanged',
        sessions: [
          {
            scope: 'compute',
            sessionId: 'session-1',
            status: 'unknown',
          },
        ],
      });
  });

  it('restores persisted sessions on reopen and resumes polling for running ones', async () => {
    jest.useFakeTimers({
      doNotFake: [
        'setImmediate',
        'hrtime',
      ],
    });

    try {
      mockExecuteCommand.mockImplementation(async (command: string) => {
        if (command === 'cannwork.getSessionStatus') {
          return { status: 'running' };
        }

        return { sessionId: 'session-1' };
      });
      storedData['profilingReport.cannbotSessions.v2'] = {
        [await computeReportHash(filePath)]: {
          sessions: { summary: 'old-session' },
          lastUsedAt: '2026-10-31T00:00:00.000Z',
        },
      };

      await ProfilingReportPanel.createOrShow(context, filePath);

      const panel = panels[0]!;

      emitReady(panel);
      await flushAsyncActions();

      expect(mockExecuteCommand)
        .toHaveBeenCalledWith('cannwork.getSessionStatus', 'old-session');
      expect(panel.webview.postMessage)
        .toHaveBeenCalledWith({
          command: 'cannbotSessionsChanged',
          sessions: [
            {
              scope: 'summary',
              sessionId: 'old-session',
              status: 'running',
            },
          ],
        });

      mockExecuteCommand.mockClear();
      await jest.advanceTimersByTimeAsync(3000);

      expect(mockExecuteCommand)
        .toHaveBeenCalledWith('cannwork.getSessionStatus', 'old-session');
    }
    finally {
      jest.useRealTimers();
    }
  });

  it('restores persisted sessions after the report file is renamed (key is content hash)', async () => {
    mockExecuteCommand.mockImplementation(async (command: string) => {
      if (command === 'cannwork.getSessionStatus') {
        return { status: 'completed' };
      }

      return { sessionId: 'session-1' };
    });

    // 同内容复制到新路径：key 只看内容，与文件名无关。
    const renamedPath = path.join(root, 'renamed.rep');

    fs.copyFileSync(filePath, renamedPath);
    storedData['profilingReport.cannbotSessions.v2'] = {
      [await computeReportHash(renamedPath)]: {
        sessions: { summary: 'old-session' },
        lastUsedAt: '2026-10-31T00:00:00.000Z',
      },
    };

    await ProfilingReportPanel.createOrShow(context, renamedPath);

    const panel = panels[0]!;

    emitReady(panel);
    await flushAsyncActions();

    expect(mockExecuteCommand)
      .toHaveBeenCalledWith('cannwork.getSessionStatus', 'old-session');
    expect(panel.webview.postMessage)
      .toHaveBeenCalledWith({
        command: 'cannbotSessionsChanged',
        sessions: [
          {
            scope: 'summary',
            sessionId: 'old-session',
            status: 'completed',
          },
        ],
      });
  });

  it('does not restore sessions when the file content changed at the same path', async () => {
    storedData['profilingReport.cannbotSessions.v2'] = {
      [await computeReportHash(filePath)]: {
        sessions: { summary: 'old-session' },
        lastUsedAt: '2026-10-31T00:00:00.000Z',
      },
    };

    // 同路径覆盖新内容：哈希随内容变化，旧记录不再命中。
    fs.writeFileSync(filePath, 'rep-bytes-v2');

    await ProfilingReportPanel.createOrShow(context, filePath);

    const panel = panels[0]!;

    emitReady(panel);
    await flushAsyncActions();

    expect(mockExecuteCommand)
      .not.toHaveBeenCalledWith('cannwork.getSessionStatus', 'old-session');
    expect(panel.webview.postMessage)
      .not.toHaveBeenCalledWith(expect.objectContaining({ command: 'cannbotSessionsChanged' }));
  });

  it('prunes the least recently used records beyond 200 entries on save', async () => {
    const map: Record<string, unknown> = {};

    for (let i = 0; i < 200; i++) {
      map[`hash-${i}`] = {
        sessions: { summary: `session-${i}` },
        lastUsedAt: new Date(2026, 0, 1, 0, 0, i)
          .toISOString(),
      };
    }

    storedData['profilingReport.cannbotSessions.v2'] = map;

    saveSessionId('hash-new', 'summary', 'session-new');
    await flushAsyncActions();

    const stored = storedData['profilingReport.cannbotSessions.v2'] as Record<string, unknown>;

    expect(Object.keys(stored))
      .toHaveLength(200);
    expect(stored['hash-0'])
      .toBeUndefined();
    expect(stored['hash-1'])
      .toBeDefined();
    expect(stored['hash-new'])
      .toEqual({
        sessions: { summary: 'session-new' },
        lastUsedAt: expect.any(String),
      });
  });

  it('logs placeholders for reference and view actions without invoking cannwork commands', async () => {
    const logSpy = jest.spyOn(console, 'log')
      .mockImplementation(() => {});

    try {
      await ProfilingReportPanel.createOrShow(context, filePath);

      const panel = panels[0]!;

      emitMessage(panel, {
        command: 'cannbotReference',
        scope: 'summary',
      });
      emitMessage(panel, {
        command: 'cannbotView',
        scope: 'memory',
      });
      await flushAsyncActions();

      expect(mockExecuteCommand).not.toHaveBeenCalled();
      expect(logSpy)
        .toHaveBeenCalledWith('[cannbot] add reference, scope=summary');
      expect(logSpy)
        .toHaveBeenCalledWith('[cannbot] view todo, scope=memory');
    }
    finally {
      logSpy.mockRestore();
    }
  });

  it('starts the optimization session with the templated prompt on performOptimization', async () => {
    await ProfilingReportPanel.createOrShow(context, filePath);

    const panel = panels[0]!;

    emitMessage(panel, {
      command: 'performOptimization',
      payload: {
        report_path: filePath,
        op_name: 'Add',
      },
    });
    await flushAsyncActions();

    expect(mockExecuteCommand)
      .toHaveBeenCalledWith(
        'cannwork.invokeAgent',
        '调用技能 tool-ops-tune 优化性能，性能目标提升5%以上，迭代轮次耗时小于5小时；\n'
        + `报告路径：${filePath}\n`
        + '算子名称：Add\n',
      );
  });

  it('opens CANNWork with an empty input and no auto-send on openCannwork', async () => {
    await ProfilingReportPanel.createOrShow(context, filePath);

    const panel = panels[0]!;

    emitMessage(panel, { command: 'openCannwork' });
    await flushAsyncActions();

    expect(mockExecuteCommand)
      .toHaveBeenCalledWith('cannwork.setInputText', '', { autoSend: false });
  });

  it('stops the session polling timer when the panel is disposed', async () => {
    jest.useFakeTimers({ doNotFake: ['setImmediate'] });

    try {
      mockExecuteCommand.mockImplementation(async (command: string) => {
        if (command === 'cannwork.getSessionStatus') {
          return { status: 'running' };
        }

        return { sessionId: 'session-1' };
      });

      const instance = await ProfilingReportPanel.createOrShow(context, filePath);

      const panel = panels[0]!;

      emitReady(panel);
      await flushAsyncActions();

      emitMessage(panel, {
        command: 'cannbotRequest',
        payload: { scope: 'summary' },
      });
      await flushAsyncActions();

      instance.dispose();
      mockExecuteCommand.mockClear();
      await jest.advanceTimersByTimeAsync(10000);

      expect(mockExecuteCommand).not.toHaveBeenCalled();
    }
    finally {
      jest.useRealTimers();
    }
  });

  it('disposes and does not retain broken panels when initializeHtml fails', async () => {
    mockTransformDistHtml.mockRejectedValueOnce(new Error('dist missing'));

    await ProfilingReportPanel.createOrShow(context, filePath);

    expect(panels[0]!.dispose)
      .toHaveBeenCalled();
    expect(mockShowErrorMessage)
      .toHaveBeenCalled();

    mockTransformDistHtml.mockResolvedValueOnce('<html>ok</html>');
    await ProfilingReportPanel.createOrShow(context, filePath);

    expect(mockCreateWebviewPanel)
      .toHaveBeenCalledTimes(2);
    expect(panels)
      .toHaveLength(2);
  });

  it('registers the file directory in localResourceRoots for webview fetch', async () => {
    await ProfilingReportPanel.createOrShow(context, filePath);

    const options = (panels[0] as FakePanel & { options: { localResourceRoots: Array<{ fsPath: string }> } }).options;

    expect(options.localResourceRoots.map((uri) => uri.fsPath))
      .toEqual(expect.arrayContaining([path.dirname(filePath)]));
  });

  it('forwards view state changes so hints can follow the active tab', async () => {
    const onActiveChanged = jest.fn();

    await ProfilingReportPanel.createOrShow(context, filePath, { onActiveChanged });

    const panel = panels[0]!;

    panel.active = false;
    panel.viewStateCallback?.();
    panel.active = true;
    panel.viewStateCallback?.();

    expect(onActiveChanged)
      .toHaveBeenNthCalledWith(1, false);
    expect(onActiveChanged)
      .toHaveBeenNthCalledWith(2, true);
  });

  it('reports the operator selected inside the report, normalizing empty payloads', async () => {
    const onOperatorChanged = jest.fn();

    await ProfilingReportPanel.createOrShow(context, filePath, { onOperatorChanged });

    const panel = panels[0]!;

    emitMessage(panel, {
      command: 'profilingReportOperatorChanged',
      operatorId: 'op2.npu.rep',
    });
    emitMessage(panel, {
      command: 'profilingReportOperatorChanged',
      operatorId: '',
    });
    emitMessage(panel, { command: 'profilingReportOperatorChanged' });

    expect(onOperatorChanged)
      .toHaveBeenNthCalledWith(1, 'op2.npu.rep');
    expect(onOperatorChanged)
      .toHaveBeenNthCalledWith(2, null);
    expect(onOperatorChanged)
      .toHaveBeenNthCalledWith(3, null);
  });

  it('calls onDispose exactly once when the panel closes', async () => {
    const onDispose = jest.fn();

    await ProfilingReportPanel.createOrShow(context, filePath, { onDispose });

    const panel = panels[0]!;

    expect(onDispose)
      .not.toHaveBeenCalled();

    panel.dispose();
    panel.dispose();

    expect(onDispose)
      .toHaveBeenCalledTimes(1);
  });

  it('refreshes the hooks when an already open report is opened again', async () => {
    await ProfilingReportPanel.createOrShow(context, filePath);

    const onOperatorChanged = jest.fn();

    await ProfilingReportPanel.createOrShow(context, filePath, { onOperatorChanged });

    expect(mockCreateWebviewPanel)
      .toHaveBeenCalledTimes(1);

    emitMessage(panels[0]!, {
      command: 'profilingReportOperatorChanged',
      operatorId: 'op1.npu.rep',
    });

    expect(onOperatorChanged)
      .toHaveBeenCalledWith('op1.npu.rep');
  });

  it('does not reload the webview when reopening the same already-hosted report', async () => {
    await ProfilingReportPanel.createOrShow(context, filePath);
    const panel = panels[0]!;

    emitReady(panel);
    await Promise.resolve();
    panel.webview.postMessage.mockClear();
    panel.reveal.mockClear();

    emitMessage(panel, {
      command: 'profilingReportOperatorChanged',
      operatorId: 'op2.npu.rep',
    });

    expect(ProfilingReportPanel.retainedOperatorId(filePath))
      .toBe('op2.npu.rep');

    await ProfilingReportPanel.createOrShow(context, filePath);

    expect(mockCreateWebviewPanel)
      .toHaveBeenCalledTimes(1);
    expect(panel.reveal)
      .toHaveBeenCalledWith(vscode.ViewColumn.Active);
    expect(panel.webview.postMessage)
      .not
      .toHaveBeenCalledWith(expect.objectContaining({ command: 'loadProfilingReport' }));
    expect(ProfilingReportPanel.retainedOperatorId(filePath))
      .toBe('op2.npu.rep');
  });

  it('keeps working without hooks', async () => {
    await ProfilingReportPanel.createOrShow(context, filePath);

    const panel = panels[0]!;

    panel.active = false;
    panel.viewStateCallback?.();
    emitMessage(panel, {
      command: 'profilingReportOperatorChanged',
      operatorId: 'op1.npu.rep',
    });
    emitReady(panel);
    await Promise.resolve();

    expect(panel.webview.postMessage)
      .toHaveBeenCalledWith(expect.objectContaining({ command: 'loadProfilingReport' }));
  });

  it('queues the hints publish state until the webview is ready and posts it after the ready handshake', async () => {
    const instance = await ProfilingReportPanel.createOrShow(context, filePath);
    const panel = panels[0]!;

    instance.setPerformanceHintsPublished(true);

    expect(panel.webview.postMessage)
      .not.toHaveBeenCalled();

    emitReady(panel);
    await Promise.resolve();

    expect(panel.webview.postMessage)
      .toHaveBeenCalledWith({
        command: 'performanceHintsPublishedChanged',
        published: true,
      });
  });

  it('posts the hints publish state immediately once the webview is ready', async () => {
    const instance = await ProfilingReportPanel.createOrShow(context, filePath);
    const panel = panels[0]!;

    emitReady(panel);
    await Promise.resolve();
    instance.setPerformanceHintsPublished(false);

    const calls = panel.webview.postMessage.mock.calls;

    expect(calls[calls.length - 1]![0])
      .toEqual({
        command: 'performanceHintsPublishedChanged',
        published: false,
      });
  });

  it('opens Problems with the current report when the webview asks for the hints', async () => {
    await ProfilingReportPanel.createOrShow(context, filePath);

    const panel = panels[0]!;

    emitReady(panel);
    await Promise.resolve();
    emitMessage(panel, { command: 'showPerformanceHintsInProblems' });
    await flushAsyncActions();

    expect(mockExecuteCommand)
      .toHaveBeenCalledWith(COMMAND_SHOW_PERFORMANCE_HINTS, filePath);
  });

  it('drops the publish state after dispose without throwing', async () => {
    const instance = await ProfilingReportPanel.createOrShow(context, filePath);
    const panel = panels[0]!;

    instance.dispose();
    panel.webview.postMessage.mockClear();

    expect(() => instance.setPerformanceHintsPublished(true)).not.toThrow();
    expect(panel.webview.postMessage)
      .not.toHaveBeenCalledWith({
        command: 'performanceHintsPublishedChanged',
        published: true,
      });
  });

  it('resolves missing Ascend C source via the host FS helper and replies to the webview', async () => {
    mockResolveProfilingSourceFile.mockResolvedValueOnce('kernel void gather_2d() {}');

    await ProfilingReportPanel.createOrShow(context, filePath);

    const panel = panels[0]!;

    emitReady(panel);
    await Promise.resolve();
    panel.webview.postMessage.mockClear();

    emitMessage(panel, {
      command: 'resolveSourceFile',
      requestId: 'req-1',
      fileName: '/build/gather_2d.asc',
      basename: 'gather_2d.asc',
    });
    await flushAsyncActions();

    expect(mockResolveProfilingSourceFile)
      .toHaveBeenCalledWith(
        {
          fileName: '/build/gather_2d.asc',
          basename: 'gather_2d.asc',
        },
        { reportPath: filePath },
      );
    expect(panel.webview.postMessage)
      .toHaveBeenCalledWith({
        command: 'resolveSourceFileResult',
        requestId: 'req-1',
        text: 'kernel void gather_2d() {}',
      });
    expect(mockShowErrorMessage).not.toHaveBeenCalled();
  });

  it('replies with null when the source resolve misses, without toasting', async () => {
    mockResolveProfilingSourceFile.mockResolvedValueOnce(null);

    await ProfilingReportPanel.createOrShow(context, filePath);

    const panel = panels[0]!;

    emitReady(panel);
    await Promise.resolve();
    panel.webview.postMessage.mockClear();

    emitMessage(panel, {
      command: 'resolveSourceFile',
      requestId: 'req-miss',
      fileName: '/build/missing.asc',
      basename: 'missing.asc',
    });
    await flushAsyncActions();

    expect(panel.webview.postMessage)
      .toHaveBeenCalledWith({
        command: 'resolveSourceFileResult',
        requestId: 'req-miss',
        text: null,
      });
    expect(mockShowErrorMessage).not.toHaveBeenCalled();
  });

  it('picks a source workspace folder and replies with the requested files', async () => {
    fs.writeFileSync(path.join(root, 'gather_2d.asc'), 'kernel void gather_2d() {}');
    mockShowOpenDialog.mockResolvedValueOnce([{ fsPath: root }]);

    await ProfilingReportPanel.createOrShow(context, filePath);

    const panel = panels[0]!;

    emitReady(panel);
    await Promise.resolve();
    panel.webview.postMessage.mockClear();

    emitMessage(panel, {
      command: 'pickSourceWorkspace',
      requestId: 'pick-1',
      requests: [{ basename: 'gather_2d.asc' }],
    });
    await flushAsyncActions();

    expect(mockShowOpenDialog)
      .toHaveBeenCalledWith(expect.objectContaining({ canSelectFolders: true }));
    expect(panel.webview.postMessage)
      .toHaveBeenCalledWith({
        command: 'pickSourceWorkspaceResult',
        requestId: 'pick-1',
        files: [
          {
            path: 'gather_2d.asc',
            text: 'kernel void gather_2d() {}',
          },
        ],
      });
    expect(mockShowErrorMessage).not.toHaveBeenCalled();
  });
});
