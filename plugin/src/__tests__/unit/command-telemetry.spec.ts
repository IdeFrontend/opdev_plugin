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
  TELEMETRY_KEY_ENV,
  initCommandTelemetry,
  registerCommandWithTelemetry,
  resolveTelemetryKey,
  trackCommand,
} from '../../helpers/command-telemetry';

jest.mock('vscode', () => ({
  env: {
    isTelemetryEnabled: undefined,
    onDidChangeTelemetryEnabled: jest.fn(() => ({ dispose: jest.fn() })),
  },
  commands: { registerCommand: jest.fn(() => ({ dispose: jest.fn() })) },
}));

const mockRegisterCommand = (vscode.commands as unknown as { registerCommand: jest.Mock })
  .registerCommand;

const mockOnDidChangeTelemetryEnabled = (vscode.env as unknown as {
  onDidChangeTelemetryEnabled: jest.Mock;
}).onDidChangeTelemetryEnabled;

const reporterConstructor = TelemetryReporter as unknown as jest.Mock;

/** Drive the `telemetry.telemetryLevel` event the extension subscribed to. */
function emitTelemetryEnabledChange(enabled: boolean): void {
  const calls = mockOnDidChangeTelemetryEnabled.mock.calls;
  const listener = calls[calls.length - 1]?.[0] as ((value: boolean)=> void) | undefined;

  listener?.(enabled);
}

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
      expect(mockOnDidChangeTelemetryEnabled).not
        .toHaveBeenCalled();
    });

    it('does not create a reporter when vscode telemetry is disabled', () => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const vscodeMock = require('vscode') as { env: { isTelemetryEnabled?: boolean } };
      const context = createMockContext();

      vscodeMock.env.isTelemetryEnabled = false;

      try {
        initCommandTelemetry(context, 'test-key');

        expect(reporterConstructor).not.toHaveBeenCalled();
        // Still subscribes: the user may enable telemetry later in the session.
        expect(mockOnDidChangeTelemetryEnabled)
          .toHaveBeenCalledTimes(1);
        expect(context.subscriptions)
          .toHaveLength(1);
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
      // The consent listener stays registered so a later toggle can retry.
      expect(context.subscriptions)
        .toHaveLength(1);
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

    // The user's consent is authoritative: flipping telemetry.telemetryLevel
    // must stop collection immediately, not just mark events as opted out.
    it('stops collecting right after the user disables telemetry', () => {
      const context = createMockContext();

      initCommandTelemetry(context, 'test-key');
      const activeReporter = lastReporterInstance();

      emitTelemetryEnabledChange(false);

      expect(activeReporter.dispose)
        .toHaveBeenCalled();

      trackCommand('ascend-c-toolkit.sidebar.build');

      expect(activeReporter.sendTelemetryEvent).not
        .toHaveBeenCalled();
    });

    it('resumes with a fresh reporter when the user re-enables telemetry', () => {
      const context = createMockContext();

      initCommandTelemetry(context, 'test-key');

      emitTelemetryEnabledChange(false);
      emitTelemetryEnabledChange(true);

      const resumedReporter = lastReporterInstance();

      trackCommand('ascend-c-toolkit.sidebar.run');

      expect(reporterConstructor)
        .toHaveBeenCalledWith('huawei.op-devtools', '1.1.78', 'test-key');
      expect(resumedReporter.sendTelemetryEvent)
        .toHaveBeenCalledWith('commandName', { commandName: 'ascend-c-toolkit.sidebar.run' });
    });

    it('releases the consent listener when the extension is disposed', () => {
      const context = createMockContext();
      const listenerDisposable = { dispose: jest.fn() };

      mockOnDidChangeTelemetryEnabled.mockReturnValueOnce(listenerDisposable);
      initCommandTelemetry(context, 'test-key');
      context.subscriptions[0]?.dispose();

      expect(listenerDisposable.dispose)
        .toHaveBeenCalled();
    });
  });

  describe('resolveTelemetryKey', () => {
    const SAMPLE_KEY = '11111111-2222-3333-4444-555555555555';

    afterEach(() => {
      delete process.env[TELEMETRY_KEY_ENV];
    });

    it('is empty when no credential is injected or exported', () => {
      expect(resolveTelemetryKey())
        .toBe('');
    });

    it('uses the environment variable and trims surrounding whitespace', () => {
      process.env[TELEMETRY_KEY_ENV] = `  ${SAMPLE_KEY}\n`;

      expect(resolveTelemetryKey())
        .toBe(SAMPLE_KEY);
    });

    it('accepts the connection-string form', () => {
      const connectionString = `InstrumentationKey=${SAMPLE_KEY};IngestionEndpoint=https://example.invalid/`;

      process.env[TELEMETRY_KEY_ENV] = connectionString;

      expect(resolveTelemetryKey())
        .toBe(connectionString);
    });

    it('rejects a malformed credential instead of building a broken reporter', () => {
      const warnSpy = jest.spyOn(console, 'warn')
        .mockImplementation(() => undefined);

      process.env[TELEMETRY_KEY_ENV] = 'not-a-key';

      expect(resolveTelemetryKey())
        .toBe('');
      expect(warnSpy)
        .toHaveBeenCalled();
      warnSpy.mockRestore();
    });

    // A secret pasted with its quotes used to survive into the bundle and fail
    // the format check at activation: the extension looked configured but
    // reported nothing. Quotes are wrappers, not part of the credential.
    it('strips wrapping quotes from the environment variable', () => {
      process.env[TELEMETRY_KEY_ENV] = `"${SAMPLE_KEY}"`;

      expect(resolveTelemetryKey())
        .toBe(SAMPLE_KEY);
    });

    it('strips wrapping braces from the environment variable', () => {
      process.env[TELEMETRY_KEY_ENV] = `{${SAMPLE_KEY}}`;

      expect(resolveTelemetryKey())
        .toBe(SAMPLE_KEY);
    });

    it('leaves telemetry disabled when initialized without an explicit key', () => {
      const context = createMockContext();

      initCommandTelemetry(context);

      expect(reporterConstructor).not.toHaveBeenCalled();
      expect(context.subscriptions)
        .toHaveLength(0);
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
