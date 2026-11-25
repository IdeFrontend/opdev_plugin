/**
 * Copyright (c) 2025 Huawei Technologies Co., Ltd.
 * This program is free software, you can redistribute it and/or modify it under the terms and conditions of
 * CANN Open Software License Agreement Version 2.0 (the "License").
 * Please refer to the License for details. You may not use this file except in compliance with the License.
 * THIS SOFTWARE IS PROVIDED ON AN "AS IS" BASIS, WITHOUT WARRANTIES OF ANY KIND, EITHER EXPRESS OR IMPLIED,
 * INCLUDING BUT NOT LIMITED TO NON-INFRINGEMENT, MERCHANTABILITY, OR FITNESS FOR A PARTICULAR PURPOSE.
 * See LICENSE in the root of the software repository for the full text of the License.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  assertTelemetryKeyInjected, resolveVsixFileName,
} from '../../../../scripts/package-extension';

describe('package-extension', () => {
  it('uses the flavor vsixBaseName for the ascend-c-toolkit flavor', () => {
    expect(resolveVsixFileName({
      name: 'asc-toolkit',
      publisher: 'cann-pub',
      version: '1.4.6',
    }))
      .toBe('ascend-c-toolkit-1.4.6.vsix');
  });

  it('defaults to the manifest name for the huawei flavor', () => {
    expect(resolveVsixFileName({
      name: 'huawei-op-devtools-vscode-plugin',
      publisher: 'huawei',
      version: '1.4.6',
    }))
      .toBe('huawei-op-devtools-vscode-plugin-1.4.6.vsix');
  });

  it('falls back to the manifest name for unknown extension ids', () => {
    expect(resolveVsixFileName({
      name: 'other-extension',
      publisher: 'other-publisher',
      version: '0.0.1',
    }))
      .toBe('other-extension-0.0.1.vsix');
  });
});

describe('assertTelemetryKeyInjected', () => {
  const statusDir = fs.mkdtempSync(path.join(os.tmpdir(), 'opdev-telemetry-status-'));

  function writeStatus(status: Record<string, unknown>): string {
    const file = path.join(statusDir, `status-${Object.keys(status)
      .join('-') || 'empty'}.json`);

    fs.writeFileSync(file, JSON.stringify(status));

    return file;
  }

  it('accepts a bundle built with a credential', () => {
    expect(() => assertTelemetryKeyInjected(writeStatus({
      telemetryKeyInjected: true,
      fingerprint: '666ff6cc',
    })))
      .not
      .toThrow();
  });

  it('rejects a bundle built without a credential', () => {
    expect(() => assertTelemetryKeyInjected(writeStatus({ telemetryKeyInjected: false })))
      .toThrow(/built without OPDEV_TELEMETRY_KEY/);
  });

  // "Variable set but artifact stale" needs a different fix (rebuild) than
  // "variable missing" (wire the secret), so the message says which one it is.
  it('points at the stale artifact when the variable is exported now', () => {
    const previous = process.env.OPDEV_TELEMETRY_KEY;

    process.env.OPDEV_TELEMETRY_KEY = '11111111-2222-3333-4444-555555555555';

    try {
      expect(() => assertTelemetryKeyInjected(writeStatus({ telemetryKeyInjected: false })))
        .toThrow(/out\/ is simply stale/);
    }
    finally {
      if (previous === undefined) {
        delete process.env.OPDEV_TELEMETRY_KEY;
      }
      else {
        process.env.OPDEV_TELEMETRY_KEY = previous;
      }
    }
  });

  // Distinct message on purpose: "set but unparsable" is the failure that used
  // to ship a healthy-looking vsix whose telemetry never reported.
  it('rejects a malformed credential with its own message', () => {
    expect(() => assertTelemetryKeyInjected(writeStatus({
      telemetryKeyInjected: false,
      telemetryKeyMalformed: true,
    })))
      .toThrow(/not a valid Application Insights credential/);
  });

  it('rejects a missing status file, i.e. an unbuilt or stale out/', () => {
    expect(() => assertTelemetryKeyInjected(path.join(statusDir, 'does-not-exist.json')))
      .toThrow(/is missing/);
  });
});
