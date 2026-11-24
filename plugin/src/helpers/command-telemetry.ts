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
 * Environment variable that carries the Application Insights credential.
 *
 * It is deliberately absent from the repository: `scripts/build-extension.ts`
 * reads it at bundle time and esbuild inlines it as `__TELEMETRY_KEY__`
 * (see `plugin/src/types/build-constants.d.ts`). Releases get it from the CI
 * secret store; a local build without it simply reports nothing.
 */
export const TELEMETRY_KEY_ENV = 'OPDEV_TELEMETRY_KEY';

const COMMAND_NAME_EVENT = 'commandName';

const COMMAND_NAME_PROPERTY = 'commandName';

// Tree-row commands bake a 16-char hex digest of their row key into the
// command id; strip it so usage aggregates on the stable command id.
const STABLE_COMMAND_ID_SUFFIX = /\.[0-9a-f]{16}$/;

let reporter: TelemetryReporter | undefined;

/** Reporter settings kept so telemetry can resume after the user re-enables it. */
let reporterConfig: {
  appName: string;
  version: string;
  key: string;
} | undefined;

/**
 * The host owns the consent decision: `telemetry.telemetryLevel` surfaces here
 * as a boolean, and `undefined` on hosts that predate the setting means "on".
 */
function isTelemetryAllowed(): boolean {
  return vscode.env.isTelemetryEnabled !== false;
}

function createReporter(): TelemetryReporter | undefined {
  if (!reporterConfig || !isTelemetryAllowed()) {
    return undefined;
  }

  try {
    return new TelemetryReporter(reporterConfig.appName, reporterConfig.version, reporterConfig.key);
  }
  catch (error) {
    console.warn('[telemetry] failed to initialize command telemetry', error);

    return undefined;
  }
}

function startReporting(): void {
  if (!reporter) {
    reporter = createReporter();
  }
}

/** Drop the reporter so nothing is buffered while telemetry is off. */
function stopReporting(): void {
  const currentReporter = reporter;

  reporter = undefined;
  currentReporter?.dispose()
    .catch(() => undefined);
}

/**
 * Resolve the Application Insights credential used by the reporter.
 *
 * Priority: `process.env.OPDEV_TELEMETRY_KEY` first, then the value inlined at
 * build time. The env var wins so QA can point an already-built bundle at a
 * staging resource without rebuilding. An empty result keeps telemetry a no-op,
 * which is the expected state for local/dev builds.
 */
export function resolveTelemetryKey(): string {
  const envKey = process.env[TELEMETRY_KEY_ENV];

  if (typeof envKey === 'string' && envKey.trim()) {
    return normalizeTelemetryKey(envKey);
  }

  // `typeof` (not a direct read): the constant only exists after esbuild's
  // `define` pass, and Jest loads this file as plain source.
  const injected = typeof __TELEMETRY_KEY__ === 'string' ? __TELEMETRY_KEY__ : '';

  return normalizeTelemetryKey(injected);
}

function normalizeTelemetryKey(rawKey: string): string {
  let key = rawKey.trim();

  // A credential copied out of a secret store or shell profile usually keeps
  // its wrapping quotes, and the runtime env override can introduce them at any
  // time. Strip that layer here too: keeping it would fail the format check
  // below and silently disable reporting.
  const quoted = key.length >= 2
    && ((key.startsWith('"') && key.endsWith('"')) || (key.startsWith('\'') && key.endsWith('\'')));

  if (quoted) {
    key = key.slice(1, -1)
      .trim();
  }

  key = key.replace(/^\{|\}$/g, '')
    .trim();

  if (!key) {
    return '';
  }

  // Accept both the legacy bare instrumentation key and the connection-string
  // form. Rejecting garbage here turns an opaque reporter failure into a
  // readable build/runtime warning.
  const looksValid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(key)
    || /InstrumentationKey=/i.test(key)
    || /IngestionEndpoint=/i.test(key);

  if (!looksValid) {
    console.warn(`[telemetry] ignoring malformed telemetry credential from ${TELEMETRY_KEY_ENV}`);

    return '';
  }

  return key;
}

/**
 * Create the telemetry reporter and keep it in sync with the user's consent.
 *
 * Nothing is created when the host reports telemetry as disabled, and a change
 * to `telemetry.telemetryLevel` takes effect immediately: turning it off
 * disposes the reporter (so no further events are collected) and turning it
 * back on recreates it.
 * @param context VSCode extension context
 * @param instrumentationKey Overrides the resolved credential (tests may pass one)
 */
export function initCommandTelemetry(
  context: vscode.ExtensionContext,
  instrumentationKey: string = resolveTelemetryKey(),
): void {
  if (!instrumentationKey) {
    return;
  }

  const packageJSON = context.extension.packageJSON as {
    publisher?: string;
    name?: string;
    version?: string;
  };

  reporterConfig = {
    appName: `${packageJSON.publisher}.${packageJSON.name}`,
    version: String(packageJSON.version ?? ''),
    key: instrumentationKey,
  };

  // Re-initialization replaces the previous instance instead of leaking it.
  stopReporting();
  startReporting();

  // Hosts that predate this event cannot signal a later change; there the
  // `isTelemetryEnabled` check inside `createReporter` is all we get.
  const onDidChangeTelemetryEnabled = vscode.env.onDidChangeTelemetryEnabled;

  const consentSubscription = typeof onDidChangeTelemetryEnabled === 'function'
    ? onDidChangeTelemetryEnabled((enabled: boolean) => {
      if (enabled) {
        startReporting();
      }
      else {
        stopReporting();
      }
    })
    : undefined;

  context.subscriptions.push({
    dispose: () => {
      consentSubscription?.dispose();
      stopReporting();
    },
  });
}

/**
 * Report a `commandName` telemetry event for a triggered feature entry.
 * @param commandId Fully qualified command id that was triggered
 */
export function trackCommand(commandId: string): void {
  // `isTelemetryAllowed` is redundant with the reporter's own guard, but it
  // keeps consent authoritative here too if the toggle fires mid-batch.
  if (!reporter || !isTelemetryAllowed()) {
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
