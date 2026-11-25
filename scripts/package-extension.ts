import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import {
  KNOWN_FLAVOR_IDS, type FlavorDefinition,
} from '../flavors/schema';

const REPO_ROOT = path.resolve(__dirname, '..');

type PackageManifest = {
  name: string;
  publisher: string;
  version: string;
};

function readJson<T>(filePath: string): T {
  return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;
}

/**
 * Resolve the .vsix artifact name for the manifest currently on disk. A flavor
 * can keep a stable artifact name (vsixBaseName) when its marketplace id changes.
 */
export function resolveVsixFileName(manifest: PackageManifest): string {
  for (const flavorId of KNOWN_FLAVOR_IDS) {
    const flavor = readJson<FlavorDefinition>(path.join(REPO_ROOT, 'flavors', flavorId, 'flavor.json'));

    if (flavor.manifest.publisher === manifest.publisher && flavor.manifest.name === manifest.name) {
      const baseName = flavor.vsixBaseName ?? flavor.manifest.name;

      return `${baseName}-${manifest.version}.vsix`;
    }
  }

  return `${manifest.name}-${manifest.version}.vsix`;
}

/** Package the currently applied flavor with the flavor's artifact naming. */
function main(): void {
  const manifest = readJson<PackageManifest>(path.join(REPO_ROOT, 'package.json'));
  const vsixFileName = resolveVsixFileName(manifest);

  // A release without a telemetry credential ships silently dead reporting —
  // much harder to notice than a failed build, so fail here instead.
  if (process.argv.includes('--require-telemetry-key')) {
    try {
      assertTelemetryKeyInjected();
    }
    catch (error) {
      // Keep the CLI output to the actionable message: this is the first thing
      // a release engineer sees when the pipeline is misconfigured.
      console.error(error instanceof Error ? error.message : String(error));
      process.exit(1);
    }
  }

  execSync(`pnpm exec vsce package --no-dependencies --allow-missing-repository --out ${vsixFileName}`, {
    cwd: REPO_ROOT,
    stdio: 'inherit',
  });
}

type TelemetryStatus = { telemetryKeyInjected?: boolean;
  telemetryKeyMalformed?: boolean };

/**
 * Fail when the bundle on disk was built without a usable telemetry credential.
 * Reads the marker written by `scripts/build-extension.ts`; the key itself is
 * never persisted.
 */
export function assertTelemetryKeyInjected(statusFile = path.join(REPO_ROOT, 'out', 'telemetry-status.json')): void {
  const hint = 'Set OPDEV_TELEMETRY_KEY (CI secret) and rebuild, or drop --require-telemetry-key for a throwaway local build.';
  let status: TelemetryStatus;

  try {
    status = readJson<TelemetryStatus>(statusFile);
  }
  catch {
    throw new Error(`[package] cannot verify telemetry configuration: ${statusFile} is missing. ${hint}`);
  }

  // A value that is present but unparsable is the nastier failure: the build
  // looks configured, yet the shipped bundle cannot report. Name it explicitly.
  if (status.telemetryKeyMalformed) {
    throw new Error('[package] OPDEV_TELEMETRY_KEY is set but not a valid Application Insights credential '
      + '(expected a bare GUID or a connection string). Check the secret for wrapping quotes, braces or a trailing newline, then rebuild.');
  }

  if (!status.telemetryKeyInjected) {
    // Distinguish "never configured" from "configured after the last build":
    // the fix is a rebuild, not hunting for a missing secret.
    const exportedNow = (process.env.OPDEV_TELEMETRY_KEY ?? '').trim() !== ''
      ? ' OPDEV_TELEMETRY_KEY is set in this shell, so out/ is simply stale: run `pnpm run compile:plugin` (or `pnpm run verify:package`) and package again.'
      : '';

    throw new Error(`[package] out/extension.js was built without OPDEV_TELEMETRY_KEY, so this .vsix would report nothing. ${hint}${exportedNow}`);
  }
}

if (process.argv[1]?.replace(/\\/g, '/')
  .endsWith('scripts/package-extension.ts')) {
  main();
}
