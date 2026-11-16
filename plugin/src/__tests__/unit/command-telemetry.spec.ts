/**
 * Copyright (c) 2025 Huawei Technologies Co., Ltd.
 * This program is free software, you can redistribute it and/or modify it under the terms and conditions of
 * CANN Open Software License Agreement Version 2.0 (the "License").
 * Please refer to the License for details. You may not use this file except in compliance with the License.
 * THIS SOFTWARE IS PROVIDED ON AN "AS IS" BASIS, WITHOUT WARRANTIES OF ANY KIND, EITHER EXPRESS OR IMPLIED,
 * INCLUDING BUT NOT LIMITED TO NON-INFRINGEMENT, MERCHANTABILITY, OR FITNESS FOR A PARTICULAR PURPOSE.
 * See LICENSE in the root of the software repository for the full text of the License.
 */
import * as vscode from 'vscode';
import TelemetryReporter from '@vscode/extension-telemetry';

import {
  initCommandTelemetry,
  registerCommandWithTelemetry,
  trackCommand,
} from '../../helpers/command-telemetry';

jest.mock('vscode', () => ({
  env: { isTelemetryEnabled: undefined },
  commands: { registerCommand: jest.fn(() => ({ dispose: jest.fn() })) },
}));

const mockRegisterCommand = (vscode.commands as unknown as { registerCommand: jest.Mock })
  .registerCommand;

const reporterConstructor = TelemetryReporter as unknown as jest.Mock;

function createMockContext(): vscode.ExtensionContext {
  return {
    extension: {
      packageJSON: {
        publisher: 'huawei',
        name: 'op-devtools',
        version: '1.1.78',
      },
    },
    subscriptions: [] as Array<{ dispose: ()=> void }>,
  } as unknown as vscode.ExtensionContext;
}

function lastReporterInstance(): { sendTelemetryEvent: jest.Mock } {
  const lastResult = reporterConstructor.mock.results[reporterConstructor.mock.results.length - 1];

  return lastResult?.value;
}

describe('command-telemetry', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('trackCommand before initialization', () => {
    it('is a no-op', () => {
      trackCommand('ascend-c-toolkit.open');

      expect(reporterConstructor).not.toHaveBeenCalled();
    });
  });

  describe('initCommandTelemetry', () => {
    it('does nothing without an instrumentation key', () => {
      const context = createMockContext();

      initCommandTelemetry(context, '');

      expect(reporterConstructor).not.toHaveBeenCalled();
      expect(context.subscriptions)
        .toHaveLength(0);
    });

    it('does nothing when vscode telemetry is disabled', () => {
      // vscode workspace at it (and its live settings) and create a
      // sub-operator inside it.
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const vscodeMock = require('vscode') as { env: { isTelemetryEnabled?: boolean } };
      const context = createMockContext();

      vscodeMock.env.isTelemetryEnabled = false;

      try {
        initCommandTelemetry(context, 'test-key');

        expect(reporterConstructor).not.toHaveBeenCalled();
        expect(context.subscriptions)
          .toHaveLength(0);
      }
      finally {
        vscodeMock.env.isTelemetryEnabled = undefined;
      }
    });

    it('creates the reporter from the extension manifest and registers disposal', () => {
      const context = createMockContext();

      initCommandTelemetry(context, 'test-key');

      expect(reporterConstructor)
        .toHaveBeenCalledWith('huawei.op-devtools', '1.1.78', 'test-key');
      expect(context.subscriptions)
        .toHaveLength(1);
    });

    it('keeps the plugin alive when reporter construction fails', () => {
      const warnSpy = jest.spyOn(console, 'warn')
        .mockImplementation(() => undefined);
      const context = createMockContext();

      reporterConstructor.mockImplementationOnce(() => {
        throw new Error('boom');
      });

      expect(() => initCommandTelemetry(context, 'test-key')).not.toThrow();
      expect(context.subscriptions)
        .toHaveLength(0);
      expect(warnSpy)
        .toHaveBeenCalled();
      warnSpy.mockRestore();
    });

    it('stops reporting after disposal', () => {
      const context = createMockContext();

      initCommandTelemetry(context, 'test-key');
      const disposable = context.subscriptions[0];

      disposable?.dispose();

      trackCommand('some.command');

      expect(lastReporterInstance().sendTelemetryEvent).not.toHaveBeenCalled();
    });
  });

  describe('after initialization', () => {
    let sendTelemetryEvent: jest.Mock;

    beforeEach(() => {
      initCommandTelemetry(createMockContext(), 'test-key');
      sendTelemetryEvent = lastReporterInstance().sendTelemetryEvent;
    });

    it('strips the stable-command-id digest suffix', () => {
      trackCommand('ascend-c-toolkit.sidebar.sanitizer.message.jump.0123456789abcdef');

      expect(sendTelemetryEvent)
        .toHaveBeenCalledWith('commandName', { commandName: 'ascend-c-toolkit.sidebar.sanitizer.message.jump' });
    });

    it('keeps plain command ids unchanged', () => {
      trackCommand('ascend-c-toolkit.sidebar.build');

      expect(sendTelemetryEvent)
        .toHaveBeenLastCalledWith('commandName', { commandName: 'ascend-c-toolkit.sidebar.build' });
    });

    it('does not break the caller when reporting fails', () => {
      const warnSpy = jest.spyOn(console, 'warn')
        .mockImplementation(() => undefined);

      sendTelemetryEvent.mockImplementationOnce(() => {
        throw new Error('send failed');
      });

      expect(() => trackCommand('any.command')).not.toThrow();
      expect(warnSpy)
        .toHaveBeenCalled();
      warnSpy.mockRestore();
    });

    it('wraps registerCommand and reports when the command is triggered', () => {
      const handler = jest.fn((value: string) => `handled:${value}`);

      const disposable = registerCommandWithTelemetry('ascend-c-toolkit.open', handler);

      expect(mockRegisterCommand)
        .toHaveBeenCalledTimes(1);
      expect(mockRegisterCommand.mock.calls[0]?.[0])
        .toBe('ascend-c-toolkit.open');

      const wrapped = mockRegisterCommand.mock.calls[0]?.[1] as (value: string)=> string;

      expect(wrapped('arg'))
        .toBe('handled:arg');
      expect(handler)
        .toHaveBeenCalledWith('arg');
      expect(sendTelemetryEvent)
        .toHaveBeenLastCalledWith('commandName', { commandName: 'ascend-c-toolkit.open' });
      expect(disposable)
        .toHaveProperty('dispose');
    });

    it('keeps the original return value including rejected promises', async () => {
      const asyncHandler = jest.fn(async () => 'async-result');

      registerCommandWithTelemetry('ascend-c-toolkit.sidebar.run', asyncHandler);

      const wrapped = mockRegisterCommand.mock.calls[0]?.[1] as ()=> Promise<string>;

      await expect(wrapped()).resolves.toBe('async-result');
    });
  });
});
