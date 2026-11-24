# asc-vscode

本仓库是 **Ascend C Toolkits** 插件的源码仓库。Ascend C Toolkits是一款面向Ascend C算子开发的一站式VS Code插件，覆盖算子工程创建、代码开发、编译部署、运行调试、异常检测和性能分析的全流程，支持CANNLab云上开发环境和本地开发环境两种使用方式。

## 概述

### 功能定位

插件基于VS Code扩展机制实现，本身不携带算子编译与仿真运行时，而是负责工程管理和流程编排：根据用户选择的工程类型和操作，自动生成并执行CANN工具链命令，最后将执行结果以树视图和报告页面的形式呈现。

### 主要功能

| 功能 | 说明 |
|------|------|
| 算子代码开发 | 提供Ascend C语法高亮、代码跳转等编辑能力。 |
| 编译部署与运行 | 一键完成算子编译、部署与运行。 |
| 算子调试 | 支持CPU孪生调试和NPU上板调试。 |
| 异常检测 | 集成msSanitizer、npu-check工具，检测算子的内存、竞争、同步等潜在问题。 |
| 性能调优 | 集成msprof、npu-compute、npusim工具，完成上板和仿真性能数据采集，并提供可视化报告。 |

> **名词说明**：标准自定义算子工程指与 [ops-math](https://gitcode.com/cann/ops-math) 等算子样例仓工程框架一致的自定义算子工程，工程内包含算子实现代码和配套的example测试代码，是最常用的算子工程形态。

### 架构

```mermaid
flowchart LR
  subgraph IDE["VS Code / WebIDE"]
    UI["Ascend C Toolkits 插件<br/>（工程管理、编译运行、<br/>调试、异常检测、性能调优）"]
    View["结果展示<br/>（树视图、报告页面）"]
  end
  subgraph Env["算子开发环境（已安装 CANN）"]
    Tools["CANN 工具链<br/>（编译器、msdebug、<br/>msSanitizer、npu-compute、<br/>msprof、npusim）"]
  end
  UI -->|生成并执行命令| Tools
  Tools -->|报告与日志| View
```

## 目录结构说明

```text
.
├── plugin/              # 插件主工程：命令、服务、视图与算子工程模板
├── web/                 # 插件 Webview 前端（基于 Vue）
├── shared/              # 插件与 Webview 共享的代码与配置
├── profiling-report/    # 性能分析报告可视化组件
├── syntaxes/            # 语法高亮定义
├── docs/                # 功能设计与使用文档
├── flavors/             # 多形态构建配置
├── scripts/             # 构建与发布脚本
└── testdata/            # 测试数据
```

## 快速入门

### 环境准备

支持以下两种环境，任选其一即可，详细步骤请参见《[使用操作文档](https://gitcode.com/cann/asc-vscode/blob/ascend-c-toolkit/docs/user_guide.md)》：

- 云上环境（推荐）：在[CANNLab](https://gitcode.com/org/cann/cannlab/environment)创建并启动连接云上环境，即可直接使用插件。
- 本地环境：准备一台已安装CANN的Linux环境（物理机或容器均可），可通过VS Code的Remote - SSH插件从Windows本机连接远端环境，或使用CANNLab提供的VS Code本地连接方式直接接入。

### 开发流程

算子开发整体分为以下五步，详细操作请参阅《[使用操作文档](https://gitcode.com/cann/asc-vscode/blob/ascend-c-toolkit/docs/user_guide.md)》：

1. 创建算子工程。
2. 开发算子：编写算子代码，完成编译和运行。
3. 调试算子：使用CPU孪生调试或NPU上板调试定位问题。
4. 异常检测：使用msSanitizer或npu-check检测算子的潜在问题。
5. 性能分析：采集性能数据，并通过可视化报告定位性能瓶颈。

## 版本号规则

版本号采用三段式 **主版本号.次版本号.修订号**（MAJOR.MINOR.PATCH）：

- **主版本号（MAJOR）**：不兼容的 API 修改。
- **次版本号（MINOR）**：向下兼容的功能性新增。
- **修订版本号（PATCH）**：向下兼容的问题修正。

发布时打标签示例：

```bash
# 主版本：不兼容的 API 修改
git tag -a v2.0.0 -m "Breaking changes in API"

# 次版本：向下兼容的功能性新增
git tag -a v1.1.0 -m "Add new export feature"

# 修订版本：向下兼容的问题修正
git tag -a v1.0.1 -m "Fixed memory leak issue"
```

## 数据与遥测

Ascend C Toolkits 在运行过程中会收集插件的使用数据并上报，用于了解功能使用情况、改进产品功能与开发体验。

**收集范围**：仅上报命令（功能入口）的触发情况——事件名 `commandName`，属性为规范化后的命令 ID。随事件附带的基础信息由 VS Code 遥测框架统一添加，包括插件名称与版本、VS Code 版本、操作系统类型与版本。**不收集**算子代码内容、文件路径、工程名称、终端输出、日志内容或用户输入。

**用途与去向**：数据发送至插件团队维护的 Application Insights 遥测资源，仅用于统计各功能入口的使用频度、定位异常或低使用率入口，不用于广告投放，也不向第三方共享。关于数据如何被处理的更多说明，请参阅[隐私声明](https://www.microsoft.com/zh-cn/privacy/privacystatement)。

**关闭方式**：本插件遵循 VS Code 的 `telemetry.telemetryLevel` 设置，与其它扩展一致：

- 在设置中搜索 `telemetry.telemetryLevel`，改为 `off`；或
- 在 `settings.json` 中配置 `"telemetry.telemetryLevel": "off"`。

关闭后立即生效：插件会释放已创建的遥测上报器，不再收集、也不再发送任何事件，所有功能不受影响；重新开启后恢复上报。该设置对所有扩展生效，更多说明见 [VS Code 遥测文档](https://code.visualstudio.com/docs/supporting/faq#_how-to-disable-telemetry-reporting)。

如所在组织对数据出域有额外要求，建议通过统一的设置策略分发上述配置。

## 相关资源

- [算子样例仓ops-math](https://gitcode.com/cann/ops-math)
- [插件发布仓](https://gitcode.com/opdevtools/plugin_release/releases)
- 问题反馈：[asc-vscode](https://gitcode.com/cann/asc-vscode/issues)（推荐）或[plugin_release](https://gitcode.com/opdevtools/plugin_release/issues)
- [mssanitizer使用文档](https://gitcode.com/Ascend/mssanitizer/blob/master/docs/zh/user_guide/mssanitizer_user_guide.md)
- [npu-check用户手册](https://gitcode.com/cann/asc-tools/blob/master/docs/zh/02_npu_check.md)
- [npu-compute使用文档](https://gitcode.com/cann/asc-tools/blob/master/docs/zh/06_npu_compute.md)
- [msopprof使用文档](https://gitcode.com/Ascend/msopprof/blob/master/docs/zh/user_guide/msopprof_user_guide.md)
- [性能分析报告功能说明](https://gitcode.com/cann/asc-vscode/blob/ascend-c-toolkit/profiling-report.md)
