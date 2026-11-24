# 遥测凭据（Application Insights Key）安全加固

本文说明命令打点（`command-telemetry`）所用 Application Insights 凭据的风险模型、当前实现与后续运维要求。

相关代码：`plugin/src/helpers/command-telemetry.ts`、`scripts/build-extension.ts`、`scripts/check-telemetry-key.mjs`、`scripts/package-extension.ts`。

---

## 1. 先厘清威胁模型

客户端遥测的接收凭据**在物理上无法对终端用户保密**：任何 `.vsix` 都能解包，`out/extension.js` 是明文 JS，抓包也能看到写入地址与凭据。因此目标不是"让 key 不可见"，而是：

| 属于真实风险 | 不属于真实风险 |
|---|---|
| 凭据进入 git 历史 → 分支、镜像、fork、PR 页面均可获取，可被伪造上报 | 被用户"读走"后用来读取数据（App Insights key 是只写入口，无查询权限） |
| 无法轮换：换 key 必须改代码 + 发版 | 用户关掉遥测（`telemetry.telemetryLevel=off` 时插件不上报，属预期行为） |
| 数据污染与成本：外部流量灌入后指标不可信、摄入量产生费用 | 合规意义上的"密钥"（不是身份凭据，不授予任何资源访问权） |
| 审计/代码扫描把"硬编码密钥"判为高危项，阻塞流水线 | |

结论：**从源码中移除 + 支持轮换 + 服务端限流** 三者组合才是完整方案，单靠"藏 key"不成立。

---

## 2. 分层方案

| 层 | 目标 | 状态 |
|---|---|---|
| L1 源码零凭据 | 仓库里不存在任何 key 字面量 | 已实现 |
| L2 构建防呆 | 发布包缺 key 时构建失败，而非静默无上报 | 已实现 |
| L3 运行时可控 | 用户/企业可关闭；内部可重定向到测试资源 | 已实现 |
| L4 服务端兜底 | 泄露后仍能止损（轮换、限流、异常告警） | **需运维执行** |
| L5 合规与透明度 | 隐私声明、数据最小化 | 见第 5 节 |

### L1 源码零凭据（构建期注入）

`scripts/build-extension.ts` 从环境变量读取凭据，通过 esbuild `define` 内联为 `__TELEMETRY_KEY__`：

```ts
define: { __TELEMETRY_KEY__: JSON.stringify(telemetryKey) }
```

`plugin/src/helpers/command-telemetry.ts` 的 `resolveTelemetryKey()` 解析顺序：

1. `process.env.OPDEV_TELEMETRY_KEY`（运行时覆盖，便于 QA 指向测试资源，无需重新构建）
2. 构建期内联的 `__TELEMETRY_KEY__`
3. 都没有 → 空字符串 → 遥测整体 no-op（本机开发、特性分支构建的默认状态）

凭据格式校验：接受 36 位 GUID，或含 `InstrumentationKey=` / `IngestionEndpoint=` 的连接串；格式不符时打印 warning 并按空值处理，避免用坏凭据构造出"看着正常但从不上报"的 reporter。

> `plugin/src/types/build-constants.d.ts` 只声明类型，**不得**写入真实值——该文件在版本库中。

### L2 构建防呆

- `scripts/check-telemetry-key.mjs`：扫描 `plugin/src`、`shared`、`scripts`，命中以下任一即退出码 1：连接串形式字面量、紧邻 `key/secret/telemetry/appinsights` 标识的 GUID 字面量、`command-telemetry.ts` 内出现的任何 GUID 字面量。已挂入 `compile:plugin`，也可单独执行 `pnpm run lint:telemetry-key`。测试用的明显占位值（`11111111-…`、`ffffffff-…`、`deadbeef-…`）会被放行，避免为了通过检查而写不直观的测试。
- `scripts/build-extension.ts` 每次构建写 `out/telemetry-status.json`，内容仅 `{"telemetryKeyInjected": true|false}`——**不落盘任何凭据**。
- `pnpm run package`（带 `--require-telemetry-key`）与 `pnpm run package:all` 在打包前校验该标记，缺失则直接失败并给出修复指引，避免发出"装上去却永不上报"的版本。

`out/` 已被 `.gitignore` 忽略，且 `.vscodeignore` / `.vsixignore` 用白名单方式只打包 `out/extension.js` 等指定文件，故标记文件不会外发。

### L3 运行时可控

- 尊重 VS Code 全局遥测开关：`vscode.env.isTelemetryEnabled === false` 时完全不初始化 reporter。
- 监听 `vscode.env.onDidChangeTelemetryEnabled`：用户中途把 `telemetry.telemetryLevel` 改为 `off` 时**立即 dispose reporter、不再收集**；重新开启则用同一份配置重建 reporter 恢复上报。`trackCommand` 另有一道兜底判断，避免开关切换的瞬间漏发。
- 老宿主（无该事件 API）降级为"仅初始化时检查一次"，由 `typeof` 判断保护，不会抛错。
- 支持环境变量覆盖，便于灰度/联调。
- 企业内网用户可通过全局遥测开关关闭，插件不做任何绕过。

### L4 服务端兜底（必须执行）

客户端凭据天然会泄露，所以"泄露之后怎么办"才是核心：

1. **轮换**：本次加固后必须作废旧 key 并签发新 key（旧 key 已存在于 `303682efd` 提交历史中）。
2. **采样与上限**：在 App Insights 侧设置采样率与每日摄入上限（DCR / daily cap），把滥用成本封顶。
3. **异常流量告警**：对事件量突增、来源区域异常设告警，第一时间发现灌入行为。
4. **数据最小化**：当前仅上报 `commandName`（且剥掉行级 16 位摘要后缀），不含路径、用户名、算子名等可识别信息，即使被伪造也不构成隐私泄露。
5. **（进阶）自建 ingestion 网关**：若对外发布且担心滥用，可在自有网关做鉴权/签名后再转发到 App Insights，凭据仅存在于网关侧，客户端持有的是可吊销的公开标识。

### L5 合规与透明度

- 插件 README（`README.md` / `README.en.md`）已新增"数据与遥测"章节，说明收集范围（仅命令 ID 与 VS Code 框架附加的版本/OS 信息）、用途、去向，以及通过 `telemetry.telemetryLevel` 关闭的方法。
- 数据处理需符合组织隐私要求；不上报任何源码、路径与个人信息。
- 透明度与实现在代码上对齐：文档承诺"关闭后立即停止收集"，对应 L3 的 `onDidChangeTelemetryEnabled` 监听，测试用例覆盖"关闭即停 / 重开恢复"两条路径。

---

## 3. 落地改动清单

| 文件 | 改动 |
|---|---|
| `plugin/src/helpers/command-telemetry.ts` | 删除硬编码 key；新增 `resolveTelemetryKey()`、`TELEMETRY_KEY_ENV`、格式校验；`initCommandTelemetry` 默认值改为解析结果 |
| `plugin/src/types/build-constants.d.ts` | 新增 `__TELEMETRY_KEY__` 构建期常量声明（仅类型） |
| `scripts/build-extension.ts` | 读取环境变量、`define` 注入、缺失时告警、写 `out/telemetry-status.json` |
| `scripts/check-telemetry-key.mjs` | 新增硬编码凭据扫描守卫 |
| `scripts/package-extension.ts` | `assertTelemetryKeyInjected()`，`--require-telemetry-key` 时校验 |
| `scripts/package-all-flavors.ts` | 每个 flavor 编译后校验 |
| `package.json` | `compile:plugin` 加入守卫；`package` 加 `--require-telemetry-key`；新增 `lint:telemetry-key` |
| `plugin/src/__tests__/unit/command-telemetry.spec.ts` | 覆盖解析优先级、去空白、格式校验、默认 no-op |

---

## 4. 操作步骤

### 4.1 CI 注入（发布流水线必做）

#### 第 1 步：确认"打包"到底发生在哪个 job

本仓 `.gitcode/workflows/PR-pipeline_asc-vscode.yml` 只做镜像选择、codecheck、md 检查，**并不执行 `pnpm run package`**；打包/上传 OBS 由共享可复用工作流（`cann/.gitcode/.gitcode/workflows/pre_action.yml@master`、`post_action.yml@master`）或流水线平台配置完成。

定位方法：打开一次成功的 `compile` 流水线，在构建日志里搜索 `vsce package`、`pnpm run package` 或 `[build-extension]`，命中的那个 step 就是要加 `env` 的位置；再判断它属于本仓 workflow 还是共享仓。

| 打包 step 所在位置 | 怎么做 |
|---|---|
| 本仓 workflow（`.gitcode/workflows/*.yml`） | 按下面 A 改，提 MR 即可 |
| 共享可复用工作流（`uses: cann/...`） | 按 B 提需求，或按 C 兜底 |
| 流水线平台界面配置（非代码） | 在平台的"构建步骤/环境变量"里加同名变量，等价于 A |

#### A. 本仓 workflow 的三种写法（由窄到宽，优先 A1）

```yaml
# A1 最推荐：只给打包 step，暴露面最小
- name: package
  env:
    OPDEV_TELEMETRY_KEY: ${{ secrets.OPDEV_TELEMETRY_KEY }}
  run: |
    pnpm run package
    cat out/telemetry-status.json
```

```yaml
# A2 给整个 job（同 job 内多个 step 都要用）
jobs:
  JOB_package:
    name: Package
    env:
      OPDEV_TELEMETRY_KEY: ${{ secrets.OPDEV_TELEMETRY_KEY }}
    steps:
      - name: package
        run: pnpm run package
```

```yaml
# A3 给整个 workflow（与现有 org_name 并列写进顶层 env:）
env:
  org_name: ${{ vars.ORG_NAME }}
  OPDEV_TELEMETRY_KEY: ${{ secrets.OPDEV_TELEMETRY_KEY }}
```

改 A3 时注意：顶层 `env:` **不会自动传给** `uses: xxx/workflow.yml@master` 这类可复用工作流。如果打包在那里，只有三条路——①该工作流声明 `with:` 输入，内部再转成 `env`（需要改共享仓）；②secret 配在共享仓侧；③按 C 兜底。

其它要点：

- 变量名必须与代码里的 `TELEMETRY_KEY_ENV` 完全一致：`OPDEV_TELEMETRY_KEY`（大小写敏感，下划线）。
- 环境变量是**父子进程继承**的：`pnpm run package` → `pnpm run compile` → `tsx scripts/build-extension` 逐级拿到同一个 `process.env`，不需要额外 `export`。但如果 CI 用 `docker exec`、`su - user`、`bash -lc` 另起 shell，环境会被重置——必须保证 `export` 与 `pnpm run package` 在同一个 shell 里。
- 不要写在 `if:` 条件里做判断（`secrets` 在该处可用性受限），需要判断时用 `env` 里放布尔标记再判。

#### B. secret 的登记（GitCode/AtomGit 侧）

1. 仓库页面 → 设置（Settings）→ CI/CD 或"流水线" → Secrets / 密钥 → 新建。
2. 名称填 `OPDEV_TELEMETRY_KEY`。
3. 值粘贴新的 instrumentation key（36 位 GUID）或完整连接串，**不要带引号、不要带换行**。
4. 打开掩码/私密开关（日志中显示 `***`），避免误打。
5. 作用范围尽量限制到受保护分支（如 `master`、`ascend-c-toolkit`），避免任意 MR 的来源分支都能读到。
6. 组织级与仓库级同名时以仓库级为准；轮换时两处都要改（若都配了）。

#### C. 兜底：平台只提供"文件"或"私密参数"

- 私密参数映射为环境变量时，与 A 完全等价，直接用。
- 只能给文件（挂载/下载）时，在**同一个 step** 内先转成环境变量再构建：

```bash
export OPDEV_TELEMETRY_KEY="$(tr -d '\r\n' < /path/to/telemetry.key)"
pnpm run package
```

构建脚本只读 `process.env`，不读文件，所以这一步的 `export` 不可省略。

#### 第 3 步：验证 secret 真的生效

构建日志会出现且只会出现其中一行：

- 成功：`[build-extension] telemetry credential injected (sha256:xxxxxxxx)`
- 未设置：`[build-extension] OPDEV_TELEMETRY_KEY is not set: this bundle reports no telemetry.`
- 值非法：`[build-extension] OPDEV_TELEMETRY_KEY does not look like an Application Insights credential (raw length N, quotes and braces already stripped). ...`

看到"未设置"就说明变量没进到那个 step，按 A/B/C 的顺序回头查，不要靠重试。

看到"值非法"说明变量到了、但值不像凭据。构建期会自动剥掉外层引号和花括号，所以真正残留的非法值通常是**中间被截断**（多行粘贴只留了半截）或**混入了日志前缀**。此时 bundle 按"无凭据"构建，打包环节会直接拦下，不会产出静默包。

#### 一个真实踩过的坑：key 带着引号

环境变量的值如果是 `"b2e968eb-…"`（含引号），会出现最坏的组合：

| 环节 | 现象 |
|---|---|
| 构建 | key 非空 → 不告警，`telemetryKeyInjected: true` |
| 打包 | 校验放行 → 正常产出 `.vsix` |
| 运行 | 带引号的字符串过不了 GUID 校验 → warn 后按空处理 → **完全不上报** |

也就是说"没报错"不等于"配好了"。现在这三层都堵住了：构建期剥引号并校验格式、非法值写进 `telemetryKeyMalformed`、打包与 `verify:vsix` 分别据此失败。`verify:vsix` 还额外检查 bundle 里是否存在 `'"key"'` 这种带引号的注入形态——指纹校验通不出这个问题，因为 GUID 正则照样能匹配到那串字符。

再用指纹确认注入的是**预期那把** key（而不是过期的旧 key）：本地算 `printf '%s' "$OPDEV_TELEMETRY_KEY" | sha256sum | cut -c1-8`，与日志里的 `sha256:` 后 8 位比对；PowerShell 可用 `Get-FileHash -InputStream ([IO.MemoryStream]::new([Text.Encoding]::UTF8.GetBytes($env:OPDEV_TELEMETRY_KEY)))`。指纹只暴露 8 位哈希，可安全留在日志里。

最后确认构建产物标记：`cat out/telemetry-status.json` 应为

```json
{ "telemetryKeyInjected": true, "telemetryKeyMalformed": false, "fingerprint": "xxxxxxxx" }
```

若打包时报 `[package] out/extension.js was built without OPDEV_TELEMETRY_KEY`，说明构建阶段没注入成功；若报 `[package] OPDEV_TELEMETRY_KEY is set but not a valid Application Insights credential`，说明注入了但值不合法。两种情况打包都会被刻意拦下。

#### 本地打包

```bash
# bash / git bash
export OPDEV_TELEMETRY_KEY='xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx'
pnpm run package
```

```powershell
# PowerShell（只影响当前会话）
$env:OPDEV_TELEMETRY_KEY = 'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx'; pnpm run package
```

```bat
:: cmd
set OPDEV_TELEMETRY_KEY=xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx && pnpm run package
```

只要一个能装、不要求上报的临时包：

```bash
pnpm run package:debug     # 走同一打包脚本，但不带 --require-telemetry-key
pnpm run package:readable  # 可读代码版，同样不校验
```

日常开发无需设置：构建打印告警并产出"无遥测"的包，属预期行为。不要用 `setx` / 系统级环境变量长期保存 key，避免被其它构建和子进程继承。

### 4.2 凭据轮换

1. 在 App Insights 资源中新建/轮换凭据，得到新 key。
2. 更新 CI secret `OPDEV_TELEMETRY_KEY`。
3. 发布新版本；旧版本仍用旧 key，待旧 key 观测到的流量收敛（建议 ≥ 2 个发布周期）后，再在资源侧禁用旧 key 的摄入。
4. 若组织要求"历史中不得存在任何凭据"，再评估用 `git filter-repo` 重写历史并强推——注意这会改写所有 commit hash，需与分支策略协同；**对本场景通常不必要，轮换即可**。

### 4.3 验收

```bash
pnpm run lint:telemetry-key     # 无硬编码凭据
pnpm run type-check             # 类型通过
cd plugin && pnpm run test:unit # 单测通过
OPDEV_TELEMETRY_KEY='<guid>' npx tsx scripts/build-extension   # 打印 sha256 指纹，status=true
npx tsx scripts/build-extension                                # 打印告警，status=false
grep -c '<guid>' out/extension.js                              # 未注入时为 0
```

CI 侧另需一条人工确认：发布流水线日志里出现 `[build-extension] telemetry credential injected (sha256:xxxxxxxx)`，且该指纹与密钥管理系统中登记的那把 key 一致。

### 4.4 本地验证打包

目标：不依赖 CI，确认 ①打包链路能跑通 ②凭据确实进了产物 ③缺凭据时会被拦下。

前置条件：`pnpm install` 已执行；当前分支的 flavor 产物已在磁盘（`pnpm run apply-flavor` 或保持仓库自身 flavor），否则 `package.json` 里的命令注册可能与源码不一致。

#### 一条命令搞定（推荐）

```bash
# bash / git bash
OPDEV_TELEMETRY_KEY='<your-key>' pnpm run verify:package
```

```powershell
# PowerShell
$env:OPDEV_TELEMETRY_KEY='<your-key>'; pnpm run verify:package
```

```bat
:: cmd
set OPDEV_TELEMETRY_KEY=<your-key> && pnpm run verify:package
```

`verify:package` = `compile:plugin`（tsc + 硬编码守卫 + 注入）→ `vsce package --require-telemetry-key` → `verify:vsix`。它会自动用环境变量里的 key 算指纹并与产物内实际注入的凭据比对，日志形如：

```text
[build-extension] telemetry credential injected (sha256:666ff6cc)
 DONE  Packaged: ascend-c-toolkit-1.5.7.vsix (116 files, 7.04 MB)
[verify-vsix] cross-checking against OPDEV_TELEMETRY_KEY (sha256:666ff6cc)
[verify-vsix] OK (116 entries)
```

任一环节失败都会停下：注入失败 `[build-extension] ... is not set`，缺凭据打包 `[package] out/extension.js was built without OPDEV_TELEMETRY_KEY ...`，指纹不符 `[verify-vsix] FAILED: no GUID literal matches ...`。

#### 分步执行（需要单独看某一步时）

```bash
export OPDEV_TELEMETRY_KEY='<your-key>'          # PowerShell: $env:OPDEV_TELEMETRY_KEY = '<your-key>'
pnpm run compile:plugin                          # tsc + 硬编码守卫 + 注入
npx tsx scripts/package-extension.ts --require-telemetry-key
pnpm run verify:vsix                             # 有环境变量时自动交叉校验
```

`compile:plugin` 只重建 `out/extension.js`，复用已有的 `out/web`；`package-extension.ts` 直接用 vsce 打包当前 `out/`，因此适合日常自检。

#### 完整复现发布包（含 web 构建，数分钟）

```bash
export OPDEV_TELEMETRY_KEY='<your-key>'
pnpm run package
pnpm run verify:vsix
```

依次执行 `precompile` → 图标字体生成 → web 构建 → 插件构建 → vsce 打包。

#### 四个检查点

1. 构建日志：成功为 `[build-extension] telemetry credential injected (sha256:xxxxxxxx)`；缺凭据为 `[build-extension] OPDEV_TELEMETRY_KEY is not set: ...`。
2. `cat out/telemetry-status.json` → `"telemetryKeyInjected": true` 且带 `fingerprint`。
3. `pnpm run verify:vsix` → 打开 `.vsix`，列出 `extension/out/extension.js` 中所有 GUID 字面量的 sha256 前缀；环境变量存在时自动比对，也可用 `--expect-fingerprint <8hex>` 显式指定（校验他处打出的包时用后者）。该脚本同时断言：`telemetry-status.json` 没被打进包、`__TELEMETRY_KEY__` 占位符已被 esbuild 替换。
4. 指纹比对：`printf '%s' "$OPDEV_TELEMETRY_KEY" | sha256sum | cut -c1-8` 应与第 1、2、3 步一致。

#### 反向验证：确认防呆真的生效

```bash
unset OPDEV_TELEMETRY_KEY
npx tsx scripts/build-extension                              # 期望打印 "is not set" 警告
npx tsx scripts/package-extension.ts --require-telemetry-key # 期望失败
# [package] out/extension.js was built without OPDEV_TELEMETRY_KEY, so this .vsix would report nothing.
```

#### 装机验证（可选）

```bash
code --install-extension ascend-c-toolkit-<version>.vsix --force
```

- 同版本号覆盖安装必须加 `--force`，否则安装器会静默跳过，表现为"装了但没生效"。
- 装好后在命令面板执行「Ascend C Toolkits: 遥测上报自检（诊断）」，按分层结论判读宿主开关、网络与上报结果。
- 若宿主 `telemetry.telemetryLevel` 为 `off`，SDK 按设计不发送任何请求——此时"查不到数据"不代表注入失败，先看自检报告。

#### 产物与仓库卫生

- `*.vsix` 与 `out/` 都在 `.gitignore` 中，不会误提交。
- 用占位 key 打出的包只能用于链路验证，**不可对外分发**；正式包必须用真 key 重打，并用 `verify:vsix` 核对指纹。
- 路线二会重写 `web/src/assets/fonts/` 下的生成物（图标字体与框架组件封装），提交前用 `git status` 核对，非预期改动用 `git restore` 还原。


---

## 5. 已知边界

- 凭据仍会随发布包分发，这是客户端遥测的固有约束；真正的隔离手段是 L4 的服务端限流与网关方案。
- 若未来需要"按用户/版本区分凭据"，可在 `resolveTelemetryKey()` 之外增加下发配置（远程配置服务），但需评估离线场景与失败降级。
- 采集项若扩展（如新增算子类型、耗时），必须先经隐私评审，且默认不上报自由文本。
