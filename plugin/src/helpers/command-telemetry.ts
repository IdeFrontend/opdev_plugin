/**
 * Copyright (c) 2025 Huawei Technologies Co., Ltd.
 * This program is free software, you can redistribute it and/or modify it under the terms and conditions of
 * CANN Open Software License Agreement Version 2.0 (the "License").
 * Please refer to the License for details. You may not use this file except in compliance with the License.
 * THIS SOFTWARE IS PROVIDED ON AN "AS IS" BASIS, WITHOUT WARRANTIES OF ANY KIND, EITHER EXPRESS OR IMPLIED,
 * INCLUDING BUT NOT LIMITED TO NON-INFRINGEMENT, MERCHANTABILITY, OR FITNESS FOR A PARTICULAR PURPOSE.
 * See LICENSE in the root of the software repository for the full text of the License.
 */
import TelemetryReporter from '@vscode/extension-telemetry';
import * as vscode from 'vscode';

/**
 * Application Insights instrumentation key. Command telemetry stays a no-op
 * while the key is empty; fill it in to enable command usage reporting.
 */
const APPLICATION_INSIGHTS_KEY = 'b2e968eb-66e2-4373-98f1-537d72c77932';

const COMMAND_NAME_EVENT = 'commandName';

const COMMAND_NAME_PROPERTY = 'commandName';

// Tree-row commands bake a 16-char hex digest of their row key into the
// command id; strip it so usage aggregates on the stable command id.
const STABLE_COMMAND_ID_SUFFIX = /\.[0-9a-f]{16}$/;

let reporter: TelemetryReporter | undefined;

/**
 * Create the telemetry reporter and hook its disposal into the extension.
 * @param context VSCode extension context
 * @param instrumentationKey Overrides the built-in key (tests may pass one)
 */
export function initCommandTelemetry(
  context: vscode.ExtensionContext,
  instrumentationKey: string = APPLICATION_INSIGHTS_KEY,
): void {
  if (vscode.env.isTelemetryEnabled === false) {
    return;
  }

  if (!instrumentationKey) {
    return;
  }

  try {
    const packageJSON = context.extension.packageJSON as {
      publisher?: string;
      name?: string;
      version?: string;
    };

    reporter = new TelemetryReporter(
      `${packageJSON.publisher}.${packageJSON.name}`,
      String(packageJSON.version ?? ''),
      instrumentationKey,
    );
    context.subscriptions.push({
      dispose: () => {
        reporter?.dispose()
          .catch(() => undefined);
        reporter = undefined;
      },
    });
  }
  catch (error) {
    console.warn('[telemetry] failed to initialize command telemetry', error);
    reporter = undefined;
  }
}

/**
 * Report a `commandName` telemetry event for a triggered feature entry.
 * @param commandId Fully qualified command id that was triggered
 */
export function trackCommand(commandId: string): void {
  if (!reporter) {
    return;
  }

  try {
    const properties = { [COMMAND_NAME_PROPERTY]: normalizeCommandId(commandId) };

    reporter.sendTelemetryEvent(COMMAND_NAME_EVENT, properties);
  }
  catch (error) {
    console.warn('[telemetry] failed to track command', error);
  }
}

/**
 * Register a command and report its usage whenever it is triggered.
 * Drop-in replacement for `vscode.commands.registerCommand`.
 * @param commandId Fully qualified command id
 * @param callback Command handler
 * @param thisArg The `this` context used when invoking the handler
 */
export function registerCommandWithTelemetry<Args extends unknown[]>(
  commandId: string,
  callback: (...args: Args)=> unknown,
  thisArg?: unknown,
): vscode.Disposable {
  return vscode.commands.registerCommand(
    commandId,
    (...args: Args) => {
      trackCommand(commandId);

      return callback(...args);
    },
    thisArg,
  );
}

function normalizeCommandId(commandId: string): string {
  return commandId.replace(STABLE_COMMAND_ID_SUFFIX, '');
}
