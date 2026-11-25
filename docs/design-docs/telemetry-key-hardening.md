# Telemetry credential hardening (Application Insights key)

How the command-telemetry credential is delivered, what the actual risk is, and what operations must do after this change.

Code: `plugin/src/helpers/command-telemetry.ts`, `scripts/build-extension.ts`, `scripts/check-telemetry-key.mjs`, `scripts/package-extension.ts`. Chinese version: [`telemetry-key-hardening-zh.md`](./telemetry-key-hardening-zh.md).

---

## 1. Threat model first

A client-side ingestion credential **cannot be kept secret from end users**: a `.vsix` unpacks to plain JavaScript and the ingestion endpoint is visible to any proxy. The goal is therefore not "hide the key":

| Real risk | Not a real risk |
|---|---|
| Credential committed to git → harvestable from branches, mirrors, forks, PR pages; anyone can forge events | A reader of the key querying your data (App Insights keys are write-only ingestion endpoints) |
| No rotation path: changing the key required a code change plus a release | Users opting out of telemetry (`telemetry.telemetryLevel=off` disables reporting by design) |
| Data poisoning and ingestion cost from external traffic | Being a security credential that grants resource access |
| Secret scanners / audits flagging "hardcoded key" and blocking the pipeline | |

So the complete answer is **remove from source + make rotation cheap + bound the damage server-side**. Hiding alone does not work.

---

## 2. Layered design

| Layer | Goal | Status |
|---|---|---|
| L1 No credential in source | No key literal anywhere in the repository | Implemented |
| L2 Build fails loudly | A release built without a key fails instead of shipping silently dead reporting | Implemented |
| L3 Runtime control | Users/enterprises can opt out; internal QA can redirect without rebuilding | Implemented |
| L4 Server-side containment | Survive a leak: rotation, throttling, anomaly alerts | **Ops action required** |
| L5 Compliance & transparency | Privacy statement, data minimisation | See §5 |

### L1 Build-time injection

`scripts/build-extension.ts` reads the credential from the environment and inlines it via esbuild `define`:

```ts
define: { __TELEMETRY_KEY__: JSON.stringify(telemetryKey) }
```

`resolveTelemetryKey()` in `plugin/src/helpers/command-telemetry.ts` resolves in this order:

1. `process.env.OPDEV_TELEMETRY_KEY` — runtime override, so QA can point an existing bundle at a staging resource.
2. The build-time `__TELEMETRY_KEY__`.
3. Neither → empty string → telemetry is a complete no-op (the default for local and feature-branch builds).

Format validation accepts a 36-char GUID or a connection string containing `InstrumentationKey=` / `IngestionEndpoint=`. Anything else logs a warning and is treated as absent, so a malformed CI secret cannot produce a reporter that looks healthy but never sends.

> `plugin/src/types/build-constants.d.ts` holds the type declaration only — it is tracked, so it must never contain a real value.

### L2 Build guards

- `scripts/check-telemetry-key.mjs` scans `plugin/src`, `shared` and `scripts` and exits 1 on any of: a connection-string literal, a GUID literal next to a `key`/`secret`/`telemetry`/`appinsights` identifier, or any GUID literal at all inside `command-telemetry.ts`. Wired into `compile:plugin`; also runnable as `pnpm run lint:telemetry-key`. Obvious test placeholders (`11111111-…`, `ffffffff-…`, `deadbeef-…`) are allowed so tests stay readable.
- Every build writes `out/telemetry-status.json` containing only `{"telemetryKeyInjected": true|false, "telemetryKeyMalformed": true|false, "fingerprint": "xxxxxxxx"|null}` — no credential ever touches disk.
- `pnpm run package` (passes `--require-telemetry-key`) and `pnpm run package:all` verify that marker before invoking `vsce`, so a release that would report nothing fails at packaging time.

`out/` is gitignored, and `.vscodeignore` / `.vsixignore` whitelist only specific files, so the marker never ships.

### L3 Runtime control

- Honours the global setting: `vscode.env.isTelemetryEnabled === false` skips reporter construction entirely.
- Environment override supported for staging/verification.
- Air-gapped or policy-restricted users turn off global telemetry; the extension never circumvents it.

### L4 Server-side containment (required)

Because the credential will leak eventually, the important question is what happens afterwards:

1. **Rotate** — the previous key is in commit `303682efd` history and must be invalidated.
2. **Sampling and daily cap** — bound ingestion cost in App Insights (DCR / daily cap).
3. **Anomaly alerts** — alert on event-volume spikes and unexpected source regions.
4. **Data minimisation** — only `commandName` is sent (with the 16-char row digest stripped), no paths, usernames or operator names, so forged events cannot carry private data.
5. **(Optional) Own ingestion gateway** — authenticate/sign at a gateway you control and keep the real credential server-side; the client then holds a revocable public identifier.

### L5 Compliance

Document "usage statistics (command names only)" and how to disable it; keep the payload free of source code, paths and personal data.

---

## 3. Change list

| File | Change |
|---|---|
| `plugin/src/helpers/command-telemetry.ts` | Removed the hardcoded key; added `resolveTelemetryKey()`, `TELEMETRY_KEY_ENV`, format check; default parameter now resolves at call time |
| `plugin/src/types/build-constants.d.ts` | Type-only declaration of `__TELEMETRY_KEY__` |
| `scripts/build-extension.ts` | Reads the env var, injects via `define`, warns when absent, writes the status marker |
| `scripts/check-telemetry-key.mjs` | New hardcoded-credential guard |
| `scripts/package-extension.ts` | `assertTelemetryKeyInjected()`, enforced under `--require-telemetry-key` |
| `scripts/package-all-flavors.ts` | Verifies the marker after each flavour build |
| `package.json` | Guard added to `compile:plugin`; `--require-telemetry-key` on `package`; new `lint:telemetry-key` |
| `plugin/src/__tests__/unit/command-telemetry.spec.ts` | Covers resolution priority, trimming, format rejection, default no-op |

---

## 4. Operations

### 4.1 CI secret

**Where does packaging run?** `.gitcode/workflows/PR-pipeline_asc-vscode.yml` in this repo only selects images and runs code/style checks — it does **not** run `pnpm run package`. Packaging happens in a shared reusable workflow (`cann/.gitcode/.gitcode/workflows/pre_action.yml@master` / `post_action.yml@master`) or in pipeline platform config.

To locate it: open a successful `compile` pipeline and search the build log for `vsce package`, `pnpm run package` or `[build-extension]`. That step is where the variable belongs.

| Where the packaging step lives | What to do |
|---|---|
| This repo's workflow | Use A below |
| Shared reusable workflow (`uses: cann/...`) | Use B or C |
| Pipeline platform UI (not in code) | Add the same-named variable to its build env — equivalent to A |

```yaml
# A1 (preferred) — narrowest scope: only the packaging step
- name: package
  env:
    OPDEV_TELEMETRY_KEY: ${{ secrets.OPDEV_TELEMETRY_KEY }}
  run: |
    pnpm run package
    cat out/telemetry-status.json
```

```yaml
# A2 — whole job
JOB_package:
  env:
    OPDEV_TELEMETRY_KEY: ${{ secrets.OPDEV_TELEMETRY_KEY }}
```

```yaml
# A3 — whole workflow, next to the existing top-level env:
env:
  org_name: ${{ vars.ORG_NAME }}
  OPDEV_TELEMETRY_KEY: ${{ secrets.OPDEV_TELEMETRY_KEY }}
```

With A3, note that top-level `env:` is **not** inherited by `uses: xxx/workflow.yml@master` calls: the callee must declare a `with:` input and map it to `env` itself, or the secret must be configured on the callee's repo, or use C.

Other points:

- The name must match `TELEMETRY_KEY_ENV` exactly: `OPDEV_TELEMETRY_KEY`.
- Env vars are inherited parent → child: `pnpm run package` → `pnpm run compile` → `tsx scripts/build-extension` all see the same `process.env`. No extra `export` needed — unless CI spawns a new shell (`docker exec`, `su - user`, `bash -lc`), which resets the environment.
- Do not branch on `secrets` inside `if:`; put the variable in `env` and test a derived flag instead.

**Registering the secret (GitCode/AtomGit):** repository → Settings → CI/CD (or "Pipelines") → Secrets → New. Name `OPDEV_TELEMETRY_KEY`, value pasted without quotes or trailing newlines, masking enabled, and scope limited to protected branches (`master`, `ascend-c-toolkit`). A repository-level secret overrides an organization-level one of the same name — update both if both exist.

**Fallback when the platform only offers a secret file:** export it in the same step, because the build reads only `process.env`:

```bash
export OPDEV_TELEMETRY_KEY="$(tr -d '\r\n' < /path/to/telemetry.key)"
pnpm run package
```

**Verifying injection.** Exactly one of these lines appears in the build log:

- `[build-extension] telemetry credential injected (sha256:xxxxxxxx)`
- `[build-extension] OPDEV_TELEMETRY_KEY is not set: this bundle reports no telemetry.`
- `[build-extension] OPDEV_TELEMETRY_KEY does not look like an Application Insights credential (raw length N, quotes and braces already stripped). ...`

"Not set" means the variable never reached that step — fix the wiring rather than retrying. The third line means the value arrived but is not a credential: wrapping quotes and braces are stripped automatically at build time, so what remains is usually a truncated paste or a log prefix. The bundle is then built without telemetry and packaging fails, so no silent release can slip out.

**A real trap: a key exported with its quotes.** `OPDEV_TELEMETRY_KEY='"b2e968eb-…"'` used to produce the worst combination — non-empty at build time (no warning, `telemetryKeyInjected: true`), accepted by the packaging check, and then rejected by the runtime GUID check, so the shipped extension reported nothing while every signal said it was configured. All three layers now catch it: the build strips and validates, `telemetryKeyMalformed` records the failure, packaging and `verify:vsix` fail on it. `verify:vsix` additionally rejects a bundle that inlines the credential as `'"key"'`, a shape the fingerprint check cannot detect because the GUID regex still matches those bytes.

Then compare the 8-char digest with `printf '%s' "$OPDEV_TELEMETRY_KEY" | sha256sum | cut -c1-8` to prove the expected key (not an expired one) was baked in. `out/telemetry-status.json` should read `{"telemetryKeyInjected": true, "telemetryKeyMalformed": false, "fingerprint": "xxxxxxxx"}`.

**Local packaging:**

```bash
export OPDEV_TELEMETRY_KEY='<key>'        # bash
$env:OPDEV_TELEMETRY_KEY = '<key>'        # PowerShell (current session only)
set OPDEV_TELEMETRY_KEY=<key> && ...      # cmd
pnpm run package
```

Throwaway package without telemetry: `pnpm run package:debug` or `pnpm run package:readable` (same packer, no `--require-telemetry-key`). Never persist the key with `setx` or a system-level variable — other builds would inherit it.

### 4.2 Rotation

1. Issue a new key on the App Insights resource.
2. Update the CI secret `OPDEV_TELEMETRY_KEY`.
3. Ship a release; keep the old key ingesting until its traffic tails off (≥ 2 release cycles), then disable ingestion for it.
4. Rewriting history with `git filter-repo` is only needed if policy demands zero credentials in history — it changes every commit hash and needs branch-strategy coordination. Rotation is normally sufficient here.

### 4.3 Verification

```bash
pnpm run lint:telemetry-key     # no hardcoded credential
pnpm run type-check             # types pass
cd plugin && pnpm run test:unit # unit tests pass
OPDEV_TELEMETRY_KEY='<guid>' npx tsx scripts/build-extension   # sha256 fingerprint, status=true
npx tsx scripts/build-extension                                # warning, status=false
grep -c '<guid>' out/extension.js                              # 0 when not injected
```

Release pipelines need one manual check as well: the build log must contain `[build-extension] telemetry credential injected (sha256:xxxxxxxx)` and that digest must match the key registered in the secret store.

### 4.4 Verifying a package locally

Goal: confirm without CI that the packaging path works, the credential really is inside the artifact, and a missing credential is blocked.

**One command (recommended):**

```bash
OPDEV_TELEMETRY_KEY='<key>' pnpm run verify:package          # PowerShell: $env:OPDEV_TELEMETRY_KEY='<key>'; pnpm run verify:package
```

`verify:package` = `compile:plugin` (tsc + hardcoded-key guard + injection) → `vsce package --require-telemetry-key` → `verify:vsix`. The last step derives the fingerprint from the exported key and cross-checks it against the credential actually inlined in the artifact:

```text
[build-extension] telemetry credential injected (sha256:666ff6cc)
 DONE  Packaged: ascend-c-toolkit-1.5.7.vsix (116 files, 7.04 MB)
[verify-vsix] cross-checking against OPDEV_TELEMETRY_KEY (sha256:666ff6cc)
[verify-vsix] OK (116 entries)
```

**Step by step:**

```bash
export OPDEV_TELEMETRY_KEY='<key>'                 # PowerShell: $env:OPDEV_TELEMETRY_KEY = '<key>'
pnpm run compile:plugin                            # tsc + hardcoded-key guard + injection
npx tsx scripts/package-extension.ts --require-telemetry-key
pnpm run verify:vsix                               # auto cross-checks when the env var is set
```

`compile:plugin` rebuilds only `out/extension.js` and reuses the existing `out/web`, so this is the routine self-check.

**Full path — reproduce the release package (minutes):** `pnpm run package && pnpm run verify:vsix` (runs precompile, icon font generation, web build, plugin build, vsce).

**Four checkpoints:**

1. Build log — `[build-extension] telemetry credential injected (sha256:xxxxxxxx)`, or `... is not set` when absent.
2. `cat out/telemetry-status.json` — `"telemetryKeyInjected": true` plus `fingerprint`.
3. `pnpm run verify:vsix` — opens the `.vsix`, prints the sha256 prefix of every GUID literal inside `extension/out/extension.js`, and requires a match when `--expect-fingerprint` is given. It also asserts that `telemetry-status.json` is not packaged and that no `__TELEMETRY_KEY__` placeholder survived.
4. Cross-check with `printf '%s' "$OPDEV_TELEMETRY_KEY" | sha256sum | cut -c1-8`.

**Negative check:**

```bash
unset OPDEV_TELEMETRY_KEY
npx tsx scripts/build-extension                              # expect the "is not set" warning
npx tsx scripts/package-extension.ts --require-telemetry-key # expect failure
```

**Install check (optional):** `code --install-extension <name>-<version>.vsix --force` (same-version reinstall is silently skipped without `--force`), then run the extension's telemetry self-test command. If the host reports `telemetry.telemetryLevel = off`, the SDK sends nothing by design — that is not an injection failure.

**Hygiene:** `*.vsix` and `out/` are gitignored. A package built with a placeholder key is for wiring checks only and must never be distributed. The full path rewrites generated files under `web/src/assets/fonts/` — review `git status` before committing.

---

## 5. Known limits

- The credential still ships inside the package; that is inherent to client-side telemetry. Server-side throttling (§L4) is the real containment.
- Per-user or per-version credentials would need remote configuration delivery, with offline and failure-degradation behaviour designed first.
- Any new telemetry field (operator type, durations, …) needs a privacy review and must not carry free-form text by default.
