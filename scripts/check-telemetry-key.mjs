#!/usr/bin/env node
/**
 * Copyright (c) 2025 Huawei Technologies Co., Ltd.
 * This program is free software, you can redistribute it and/or modify it under the terms and conditions of
 * CANN Open Software License Agreement Version 2.0 (the "License").
 * Please refer to the License for details. You may not use this file except in compliance with the License.
 * THIS SOFTWARE IS PROVIDED ON AN "AS IS" BASIS, WITHOUT WARRANTIES OF ANY KIND, EITHER EXPRESS OR IMPLIED,
 * INCLUDING BUT NOT LIMITED TO NON-INFRINGEMENT, MERCHANTABILITY, OR FITNESS FOR A PARTICULAR PURPOSE.
 * See LICENSE in the root of the software repository for the full text of the License.
 */

/**
 * Regression guard: no Application Insights credential may live in tracked
 * source. The telemetry key is injected at build time from the environment
 * (see docs/design-docs/telemetry-key-hardening.md); pasting one back into a
 * file is the failure mode this check exists to catch before it reaches a
 * commit.
 *
 * Exit code 1 lists every offending file:line.
 */
import {
  readdirSync, readFileSync,
} from 'node:fs';
import {
  dirname, extname, join, relative,
} from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const SCAN_ROOTS = [
  'plugin/src',
  'shared',
  'scripts',
];

const SKIP_DIRS = new Set([
  'node_modules',
  'out',
  'dist',
  'coverage',
  '.git',
]);

const SOURCE_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.mts',
  '.cts',
  '.js',
  '.mjs',
  '.cjs',
  '.vue',
  '.json',
]);

const GUID_PATTERN = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

// Placeholders used by tests (11111111-…, ffffffff-…, deadbeef-…) are not real
// credentials; a genuine Azure key never starts with a repeated or word-like
// hex run. Keep tests readable instead of banning key-shaped constants.
const PLACEHOLDER_PREFIXES = /^(?:0{8}|1{8}|a{8}|f{8}|deadbeef|12345678)/i;

const RULES = [
  {
    message: 'Application Insights connection string hardcoded',
    pattern: /InstrumentationKey\s*=\s*[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i,
  },
  {
    message: 'GUID literal next to a telemetry/key identifier',
    pattern: GUID_PATTERN,
    requires: /key|secret|telemetry|appinsights|instrumentation/i,
  },
  {
    message: 'GUID literal in the telemetry helper',
    pattern: GUID_PATTERN,
    file: /helpers[/\\]command-telemetry\.ts$/i,
  },
];

// The check script itself documents the patterns it bans.
const SELF_PATH = fileURLToPath(import.meta.url);

function* walk(dir) {
  let entries;

  try {
    entries = readdirSync(dir, { withFileTypes: true });
  }
  catch {
    return;
  }

  for (const entry of entries) {
    const fullPath = join(dir, entry.name);

    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) {
        yield* walk(fullPath);
      }

      continue;
    }

    if (entry.isFile() && SOURCE_EXTENSIONS.has(extname(entry.name)
      .toLowerCase())) {
      yield fullPath;
    }
  }
}

const violations = [];

for (const scanRoot of SCAN_ROOTS) {
  for (const filePath of walk(join(ROOT, scanRoot))) {
    if (filePath === SELF_PATH) {
      continue;
    }

    const relativePath = relative(ROOT, filePath)
      .replace(/\\/g, '/');
    const lines = readFileSync(filePath, 'utf8')
      .split(/\r?\n/);

    lines.forEach((line, index) => {
      const guid = line.match(GUID_PATTERN)?.[0];

      if (guid && PLACEHOLDER_PREFIXES.test(guid)) {
        return;
      }

      for (const rule of RULES) {
        const matched = rule.pattern.test(line)
          && (!rule.requires || rule.requires.test(line))
          && (!rule.file || rule.file.test(relativePath));

        if (matched) {
          violations.push({
            file: relativePath,
            line: index + 1,
            message: rule.message,
          });
        }
      }
    });
  }
}

if (violations.length > 0) {
  console.error('[check-telemetry-key] hardcoded telemetry credential found:');

  for (const violation of violations) {
    console.error(`  ${violation.file}:${violation.line}  ${violation.message}`);
  }

  console.error('\nRemove the literal. The build injects the credential from the OPDEV_TELEMETRY_KEY '
    + 'environment variable; see docs/design-docs/telemetry-key-hardening.md.');
  process.exit(1);
}

console.log('[check-telemetry-key] no hardcoded telemetry credential found');
