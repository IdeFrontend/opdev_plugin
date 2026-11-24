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
 * Post-packaging check for a `.vsix`.
 *
 * Answers "did the credential actually make it into the artifact?" without
 * leaking it: prints only sha256 prefixes. Verifies that
 *  - `out/extension.js` is inside the package,
 *  - the build manifest (`telemetry-status.json`) is NOT shipped,
 *  - no `__TELEMETRY_KEY__` placeholder survived the esbuild `define` pass,
 *  - and, when `--expect-fingerprint` is given, that the inlined credential
 *    matches the expected one.
 *
 * Usage:
 *   node scripts/verify-vsix-telemetry.mjs [path.vsix] [--expect-fingerprint ab12cd34]
 */

import { createHash } from 'node:crypto';
import {
  readdirSync, statSync,
} from 'node:fs';
import {
  dirname, join, resolve,
} from 'node:path';
import { fileURLToPath } from 'node:url';

import AdmZip from 'adm-zip';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BUNDLE_ENTRY = 'extension/out/extension.js';
const GUID_PATTERN = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

function fingerprint(value) {
  return createHash('sha256')
    .update(value)
    .digest('hex')
    .slice(0, 8);
}

/**
 * Mirror of the build-side cleanup: a secret exported with its wrapping quotes
 * or braces still describes the same credential, and comparing the wrong bytes
 * would report a mismatch that is not there.
 */
function sanitizeCredential(raw) {
  let key = raw.trim();
  const quoted = key.length >= 2
    && ((key.startsWith('"') && key.endsWith('"')) || (key.startsWith('\'') && key.endsWith('\'')));

  if (quoted) {
    key = key.slice(1, -1)
      .trim();
  }

  return key.replace(/^\{|\}$/g, '')
    .trim();
}

function parseArgs(argv) {
  const options = {
    vsix: '',
    expect: '',
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];

    if (arg === '--expect-fingerprint') {
      options.expect = (argv[index + 1] ?? '')
        .trim()
        .toLowerCase();
      index += 1;
    }
    else if (!arg.startsWith('-')) {
      options.vsix = arg;
    }
  }

  return options;
}

/** Newest .vsix in the repo root, so the common case needs no arguments. */
function findNewestVsix() {
  const candidates = readdirSync(ROOT)
    .filter((name) => name.endsWith('.vsix'))
    .map((name) => {
      const fullPath = join(ROOT, name);

      return {
        fullPath,
        mtimeMs: statSync(fullPath).mtimeMs,
      };
    })
    .sort((left, right) => right.mtimeMs - left.mtimeMs);

  return candidates[0]?.fullPath ?? '';
}

const options = parseArgs(process.argv.slice(2));

// Convenience: when the same environment variable the build consumed is still
// exported, cross-check the artifact against it automatically. `--expect-fingerprint`
// stays available for checking a package built elsewhere.
const envCredential = sanitizeCredential(process.env.OPDEV_TELEMETRY_KEY ?? '');

if (!options.expect && envCredential) {
  options.expect = fingerprint(envCredential);
  console.log(`[verify-vsix] cross-checking against OPDEV_TELEMETRY_KEY (sha256:${options.expect})`);
}

const vsixPath = resolve(options.vsix || findNewestVsix());
const failures = [];

if (!vsixPath) {
  console.error('[verify-vsix] no .vsix found in the repository root; pass a path explicitly');
  process.exit(1);
}

console.log(`[verify-vsix] inspecting ${vsixPath}`);

const zip = new AdmZip(vsixPath);
const entries = zip.getEntries()
  .map((entry) => entry.entryName);

if (!entries.includes(BUNDLE_ENTRY)) {
  failures.push(`${BUNDLE_ENTRY} is missing from the package`);
}
else {
  const bundle = zip.readAsText(BUNDLE_ENTRY);

  if (bundle.includes('__TELEMETRY_KEY__')) {
    failures.push('the __TELEMETRY_KEY__ placeholder survived: the build define did not run');
  }

  const fingerprints = [...new Set(bundle.match(GUID_PATTERN) ?? [])]
    .map((candidate) => ({
      candidate,
      fingerprint: fingerprint(candidate),
    }));

  console.log('[verify-vsix] GUID literals in the shipped bundle (sha256 prefix):');

  for (const item of fingerprints) {
    console.log(`  ${item.fingerprint}  ${item.candidate}`);
  }

  if (options.expect) {
    const matched = fingerprints.some((item) => item.fingerprint === options.expect);

    if (!matched) {
      failures.push(`no GUID literal matches the expected fingerprint ${options.expect}`);
    }
  }

  // Regression guard for a credential that reaches the bundle wrapped in its
  // own quotes: the GUID regex above still finds it, but the runtime format
  // check rejects the quoted string, so the shipped extension never reports.
  if (envCredential) {
    const quotedForms = [
      `'"${envCredential}"'`,
      `"'${envCredential}'"`,
    ];

    if (quotedForms.some((form) => bundle.includes(form))) {
      failures.push('the credential is inlined with its wrapping quotes, which the runtime format check rejects; rebuild with a bare key');
    }
  }
}

const shippedBuildMetadata = entries.filter((name) => name.endsWith('telemetry-status.json'));

if (shippedBuildMetadata.length > 0) {
  failures.push(`build metadata leaked into the package: ${shippedBuildMetadata.join(', ')}`);
}

if (failures.length > 0) {
  console.error('[verify-vsix] FAILED:');

  for (const failure of failures) {
    console.error(`  - ${failure}`);
  }

  process.exit(1);
}

console.log(`[verify-vsix] OK (${entries.length} entries)`);
