# NPUSim 性能分析报告指南——已交付功能

本指南仅包含截至 **2026 年 11 月 5 日**在 Blue Zone 完整可用的 NPUSim 性能分析报告功能。
功能编号、顺序、表结构和界面说明与[完整报告指南](https://gitcode.com/churkinaleksandr/asc-vscode-draft/blob/main/profiling_report_guide.md)一致。
[英文版](npusim-profiling-report-guide.md)包含相同的功能。

各功能章节说明其 `.npu-rep` 数据、相关表与字段以及现有界面。
共享表只在一处记录，并从使用它们的功能章节引用。
具体归档的准确表结构与导出状态以 manifest 为准；依赖数据的功能仍需
合适的采集输入，部分功能还需启用相应分析。

截图取自昇腾性能分析报告查看器的英文界面，存放于 `assets/npusim-profiling-report-guide/`。
本版本的所有功能章节均标记为 ✅。

## 目录

<!-- TOC -->

- [NPU 报告格式](#npu-报告格式)
  - [生成并定位归档](#生成并定位归档)
  - [了解归档内容](#了解归档内容)
  - [读取清单和 CSV 文件](#读取清单和-csv-文件)
  - [读取二进制容器](#读取二进制容器)
  - [共享元数据](#共享元数据)
- [通用功能](#通用功能)
  - [1. 架构图（Architecture Diagram）✅](#1-架构图architecture-diagram)
  - [11. 流水线利用率（Pipelines Utilization）✅](#11-流水线利用率pipelines-utilization)
  - [1. 指令执行时间线（Instruction Execution Timeline）✅](#1-指令执行时间线instruction-execution-timeline)
  - [7. SIMD VF 流水线（SIMD VF Pipelines）✅](#7-simd-vf-流水线simd-vf-pipelines)
  - [8. SIMD IPC ✅](#8-simd-ipc-)
  - [9. SIMD 向量利用率（SIMD Vector Utilization）✅](#9-simd-向量利用率simd-vector-utilization)
  - [17. MTE 与存储利用率（MTE & Memory Utilization）✅](#17-mte-与存储利用率mte--memory-utilization)
  - [18. Cube 利用率（Cube Utilization）✅](#18-cube-利用率cube-utilization)
  - [20. Scalar/VF 气泡分析（Scalar/VF Bubble Analysis）✅](#20-scalarvf-气泡分析scalarvf-bubble-analysis)
- [性能提示](#性能提示)
  - [共享提示表](#共享提示表)
  - [1.1. 小规模启动（Small Grid）✅](#11-小规模启动small-grid)
  - [1.3. 尾效应（Tail Effect）✅](#13-尾效应tail-effect)
  - [3.1.2. 低 SIMD IPC（Low SIMD IPC）✅](#312-低-simd-ipclow-simd-ipc)
  - [3.1.3. 基于 VF PMU 的提示（VF PMU Based Hints）✅](#313-基于-vf-pmu-的提示vf-pmu-based-hints)

<!-- /TOC -->

<a id="npu-report-format"></a>

## NPU 报告格式

<a id="generate-and-locate-an-archive"></a>

### 生成并定位归档

根据已有仿真记录生成报告：

```bash
npusim report -e /path/to/record -o /path/to/report
```

录制命令和采集选项见[中文用户指南](https://gitcode.com/cann/npu-simulator/blob/master/docs/zh/user_guide/01_user_guide.md)。

导出阶段为每个已处理的契约数据库生成一个归档。典型路径如下：

```text
report/
└── results/
    └── <launch_id>_<kernel_name>_reports/
        └── <db_stem>.npu-rep
```

归档文件名来自数据库文件名，报告目录也可以使用数据库主文件名。如果找不到匹配的报告目录，导出器会直接在报告输出目录下生成仅包含 CSV 和清单的归档。导出失败会产生警告，但不会使报告命令失败；缺少预期归档时应检查这些警告。

<a id="understand-the-payload"></a>

### 了解归档内容

| 内容 | 包含条件 | 用途 |
| --- | --- | --- |
| `manifest.json` | 由数据库导出器写入 | 数据库标识、导出时间、对象清单、列、行数及查询错误 |
| `<table_name>.csv` | 非空且查询成功的用户表各生成一个文件 | 采集事件、字典、元数据及分析结果 |
| `<view_name>.csv` | 非空且查询成功的用户视图各生成一个文件 | 导出时物化的聚合与关联结果 |
| 报告 JSON 文件 | 从匹配的报告目录复制 | 汇总、指令轨迹、核心活动及可选报告 |

导出器枚举所有数据库表和视图，但排除以 `sqlite_` 开头的对象，不使用固定白名单。因此，后续版本可能包含更多数据库对象。`manifest.json` 列出本次导出的数据库对象；容器条目则列出包括报告 JSON 在内的所有打包文件。

标准导出先将 CSV 和 JSON 暂存到一个扁平目录，打包后删除该目录。归档内容示例如下：

```text
<db_stem>.npu-rep
├── manifest.json
├── KernelInfo.csv
├── ExecutedInstructions.csv
├── CoreTypes.csv
├── InstrTypes.csv
├── PipesUtilization.csv
├── summary.json
├── aicore_utilization.json
├── core_0_tracing_report_0.json
├── core_0_tracing_report_1.json
├── core_0_smart_pipe_report_0.json
├── core_0_critical_path_report_0.json
├── <db_stem>_vf_report.json
├── MemoryHeatmapLayout.csv
└── MemoryHeatmapCells.csv
```

打包发生在为仪表板重新组织报告目录之前。因此，即使磁盘上的文件后来命名为 `core_0/trace_core0.json`，归档中仍保留 `core_0_tracing_report_0.json` 等引擎文件名。`.json.gz` 文件会解压后以 `.json` 条目存储。读取方必须支持多个轨迹分块。

标准导出不包含 SQLite 数据库本身、原始仿真器日志、核函数可执行文件、HTML 报告或仪表板的 HTML/JavaScript/CSS。本文针对不提供目标文件的当前工作流；该工作流不具备源码关联和调用树数据。

<a id="read-the-manifest-and-csv-files"></a>

### 读取清单和 CSV 文件

清单包含以下字段：

| 字段 | 含义 |
| --- | --- |
| `database` | 生成机器上被导出数据库的绝对路径 |
| `exported_at` | ISO 8601 格式的 UTC 导出时间戳 |
| `total_objects`, `total_tables`, `total_views` | 发现的数据库对象数，包含空对象 |
| `total_rows` | 已导出对象行数之和，包含表和视图 |
| `objects` | 对象元数据记录 |

每条对象记录包含 `name`、`type`（`table` 或 `view`）、`row_count` 和 `columns`。每列包含 `name` 与声明的 SQLite `type`；表达式或视图列的类型可以为空字符串。可选的 `file` 字段给出导出的 CSV 文件名，`error` 字段记录对象查询失败。

空对象的 `row_count` 为 0，不生成 CSV。应区分空对象、模式中不存在的对象以及导出失败的对象。`total_rows` 也不是唯一执行事件数，因为视图可能重复或聚合表数据。

CSV 使用 UTF-8、逗号分隔、数据库列顺序的表头，以及 Python `csv.writer` 的引号规则和 CRLF 行尾。SQL `NULL` 导出为空字段，二进制值导出为带 `0x` 前缀的小写十六进制文本，其他值保留数值或文本表示。导出后无法区分空字符串与 SQL `NULL`。应使用 CSV 解析器，尤其是处理包含 JSON 或指令参数的列时；查询没有 `ORDER BY`，不能假设行顺序固定。

<a id="read-the-binary-container"></a>

### 读取二进制容器

`.npu-rep` 是自定义二进制容器，由头部、文件描述符数组和连续的文件内容组成。整数字段采用小端序，不包含对齐填充。

36 字节头部使用 Python struct 格式 `<8sIHHIIIQ`：

| 字段 | 字节数 | 值或含义 |
| --- | --- | --- |
| `magic` | 8 | ASCII 字符串 `npu-rep`，后接一个零字节 |
| `version` | 4 | `0x00010000`；主版本、次版本和补丁版本分别编码为 `major << 16`、`minor << 8` 和 `patch` |
| `origin` | 2 | `1` 表示性能分析来源 |
| `repHeadLength` | 2 | `36` |
| `fileInfoCount` | 4 | 条目数量 |
| `fileInfoLength` | 4 | `160` |
| `reserved` | 4 | `0` |
| `npuRepLength` | 8 | 当前容器的总字节数 |

每个 160 字节描述符使用 struct 格式 `<8s128sHHIQQ`：

| 字段 | 字节数 | 值或含义 |
| --- | --- | --- |
| `magic` | 8 | 与头部相同的魔数 |
| `fileName` | 128 | 不含目录的文件名，编码后最多 127 字节，其余填零 |
| `type` | 2 | 内容类型标识符 |
| `reserved` | 2 | `0` |
| `reserved1` | 4 | `0` |
| `fileLength` | 8 | 内容字节数 |
| `fileRepOffset` | 8 | 内容相对于当前容器起始位置的偏移 |

类型编号：`1` 为嵌套报告，`2` 为 JSON，`3` 为 JSONL，`4` 为 CSV，`5` 为 SQLite3，`6` 为 protobuf。这些是容器支持的类型；本文所述标准导出只提供 CSV 和 JSON 内容。

打包器按编码后的文件名排序。如果输入包含子目录，会递归地将其保存为 `<directory_name>.npu.rep`，类型为 `1`；嵌套容器的偏移从其自身起点计算。这与标准导出的扁平内容不同。容器直接存储未压缩的内容字节，校验规则见[打包器实现](https://gitcode.com/cann/npu-simulator/blob/master/npusim/prof/tools/pack_npu_rep.py)。

<a id="shared-metadata"></a>

### 共享元数据

以下元数据、字典和指令构成汇总由后续功能共享。动态指令 ID 用于关联单次执行的分析结果；PC 表示静态地址，可在多次执行中重复。区分执行上下文时应同时保留核心 ID 和核心类型。数值 ID 仅在当前归档内有效。

指令时间字段的单位是仿真器 tick，持续时间为结束值减去开始值。频率为 `f` GHz 时，`duration_ns = duration_ticks / f`。即使 `displayTimeUnit` 为 `ns`，Chrome trace 的 `ts` 和 `dur` 仍以微秒计，通常按架构频率换算。`--no-ticks-to-ns` 则先将一个 tick 视为一纳秒，再换算为微秒。

下文 SQLite 类型指声明的类型亲和性；“未声明”表示列或视图表达式没有声明类型，但值仍可能是数值。SQL NULL 导出为空 CSV 字段，布尔值编码为 0 或 1。`AnalysisState` 记录分析是否成功执行，不保证结果非空。功能选项可通过后端环境变量 `BIPROF_OPTS` 传入；启用分析器后仍需要合适的采集数据。[语义参数访问器](https://gitcode.com/cann/npu-simulator/blob/master/npusim/prof/src/common/extend_params.py) 列出各分析使用的 `ExtendParams` 字段。

<a id="table-kernelinfo"></a>

#### KernelInfo

数据库表。

每个核函数元数据项占一条属性/值记录。常见属性有 `name`、`launch_id`、`arch`、`frequency_ghz`、`exec_time_ticks`、`exec_time_ns`、`instrs_exec_num`、`ai_core_active`、`scalar_ipc`、`helper_version` 和 `contract_version`。单位取决于具体属性，值也可能以文本存储。

| 字段 | SQLite 类型 | 含义 |
| --- | --- | --- |
| `KernelInfoAttr` | `VARCHAR(20)` | 元数据属性名，例如 `exec_time_ticks` 或 `frequency_ghz`。 |
| `KernelInfoVal` | 未声明 | 对应属性的值；应按属性解释，不能假设所有行具有相同数值类型。 |

<a id="table-coretypes"></a>

#### CoreTypes

数据库表。

核心组件字典。应通过此表解析数值 ID，不要硬编码映射。

| 字段 | SQLite 类型 | 含义 |
| --- | --- | --- |
| `CoreTypeId` | `INTEGER` | 核心组件的数值标识符。 |
| `CoreTypeName` | `VARCHAR(20)` | 可读的核心组件名称。 |

<a id="table-instrtypes"></a>

#### InstrTypes

数据库表。

指令流水线/类型字典。应通过此表解析数值 ID，不要硬编码映射。

| 字段 | SQLite 类型 | 含义 |
| --- | --- | --- |
| `InstrTypeId` | `INTEGER` | 指令流水线/类型的数值标识符。 |
| `InstrTypeName` | `VARCHAR(20)` | 可读的指令流水线/类型名称。 |

<a id="table-instrqueuetypes"></a>

#### InstrQueueTypes

数据库表。

指令队列/分组字典。应通过此表解析数值 ID，不要硬编码映射。

| 字段 | SQLite 类型 | 含义 |
| --- | --- | --- |
| `InstrQueueTypeId` | `INTEGER` | 指令队列/分组的数值标识符。 |
| `InstrQueueTypeName` | `VARCHAR(20)` | 可读的指令队列/分组名称。 |

<a id="table-analysisstate"></a>

#### AnalysisState

数据库表。

已注册分析的完成状态。

| 字段 | SQLite 类型 | 含义 |
| --- | --- | --- |
| `AnalysisName` | `VARCHAR(70)` | 内部分析标识符。 |
| `AnalysisPassed` | `BOOLEAN` | 分析成功完成为 1，否则为 0；不是核函数性能评价。 |

直方图视图按流水线/类型或助记符汇总动态指令数量和持续时间之和，用于描述整个核函数的指令构成。`ActiveInstrTypes` 列出动态执行流中实际出现的类型。指令可能重叠执行，因此持续时间之和可以超过核函数经过时间。

<a id="table-instrtypehistcount"></a>

#### InstrTypeHistCount

数据库视图，导出为 CSV。

按流水线/类型名称分组的指令直方图。

| 字段 | SQLite 类型 | 含义 |
| --- | --- | --- |
| `Type` | `VARCHAR(20)` | 来自 `InstrTypes` 的指令类型/流水线名称。 |
| `Count` | 未声明 | 此组的动态指令数量。 |

<a id="table-instrtypehistclocks"></a>

#### InstrTypeHistClocks

数据库视图，导出为 CSV。

按流水线/类型名称分组的指令直方图。

| 字段 | SQLite 类型 | 含义 |
| --- | --- | --- |
| `Type` | `VARCHAR(20)` | 来自 `InstrTypes` 的指令类型/流水线名称。 |
| `TickCount` | 未声明 | 此组指令持续时间之和，单位为仿真器 tick。 |

<a id="table-instrnamehistcount"></a>

#### InstrNameHistCount

数据库视图，导出为 CSV。

按采集助记符分组的指令直方图。

| 字段 | SQLite 类型 | 含义 |
| --- | --- | --- |
| `Name` | `VARCHAR(100)` | 来自 `ExecutedInstructions` 的指令助记符。 |
| `Count` | 未声明 | 此组的动态指令数量。 |

<a id="table-instrnamehistclocks"></a>

#### InstrNameHistClocks

数据库视图，导出为 CSV。

按采集助记符分组的指令直方图。

| 字段 | SQLite 类型 | 含义 |
| --- | --- | --- |
| `Name` | `VARCHAR(100)` | 来自 `ExecutedInstructions` 的指令助记符。 |
| `TickCount` | 未声明 | 此组指令持续时间之和，单位为仿真器 tick。 |

<a id="table-activeinstrtypes"></a>

#### ActiveInstrTypes

数据库视图，导出为 CSV。

动态执行流中出现的不同指令流水线/类型名称。

| 字段 | SQLite 类型 | 含义 |
| --- | --- | --- |
| `Name` | `VARCHAR(20)` | 来自 `InstrTypes` 的指令流水线/类型名称。 |

<a id="general-features"></a>

## 通用功能

<a id="1-architecture-diagram-"></a>

### 1. 架构图（Architecture Diagram）✅

架构图汇总计算和存储组件之间的数据搬运，数据来自传输分析、矩阵/fixpipe 参数和流水线利用率。归档以 CSV 保存支撑指标，渲染后的架构图文件属于单独的报告产物。`UbRwStatistics` 提供采集到的逐指令 UB 流量统计，用于架构级带宽分析。

`ArchDiagramMetrics` 保存命名指标：后缀 `_gbs` 表示路径聚合传输率，`_cnt` 表示事务数，`_ratio` 表示按事务归一化的传输率；其他命名指标遵循各自定义。聚合率将处理字节数除以活跃核心数、核函数经过秒数及 `2^30`；尽管字段名使用 GB，实际采用二进制字节尺度。按事务归一化的速率不是各事务速率的简单算术平均。比较不同运行时应使用相同路径和分母。

**相关表：** [ArchDiagramMetrics](#table-archdiagrammetrics), [KernelInfo](#table-kernelinfo), [DmaMovProcessedBytes](#table-dmamovprocessedbytes), [UbRwStatistics](#table-ubrwstatistics), [MmadParams](#table-mmadparams), [FixpParams](#table-fixpparams), [PipesUtilization](#table-pipesutilization).

[实现](https://gitcode.com/cann/npu-simulator/blob/master/npusim/prof/src/backend/analyzers/arch_diagram_analyzer.py).

<a id="table-archdiagrammetrics"></a>

#### ArchDiagramMetrics

数据库表。

架构级分析的命名指标，包括路径吞吐率、事务数和部分比率。指标名称决定数值的单位。

| 字段 | SQLite 类型 | 含义 |
| --- | --- | --- |
| `ArchDiagramId` | `INTEGER` | 此指标行的标识符。 |
| `ArchDiagramParameterName` | `VARCHAR(20)` | 指标名称；路径后缀 `_gbs` 为聚合率，`_cnt` 为事务数，`_ratio` 为该路径按事务归一化的速率。其他命名比率遵循各自定义。 |
| `ArchDiagramParameterValue` | `REAL` | 指标数值；其含义见对应带宽定义和分析器公式。 |

<a id="table-ubrwstatistics"></a>

#### UbRwStatistics

数据库表。

采集器提供的逐指令 UB 流量统计，用于向量/共享存储带宽分析。

| 字段 | SQLite 类型 | 含义 |
| --- | --- | --- |
| `ExecInstrId` | `INTEGER` | 动态指令标识符，关联 `ExecutedInstructions.ExecInstrId`。 |
| `ProcessedBytes` | `INTEGER` | 对应分析计算的指令处理字节数。 |
| `UbAccessType` | `INTEGER` | 访问类别：当前枚举中，1 为 SIMT 读，2 为 SIMT 写，3 为 SIMD 读，4 为 SIMD 写。 |
| `SimtDataCache` | `BOOLEAN` | 是否使用 SIMT 数据缓存路径，编码为 0 或 1。 |

**界面与截图**

昇腾性能分析报告查看器在侧栏 **Memory load analysis** 拓扑图中展示架构级数据搬运，并支持 **Full screen**。边标签及指标来自 `ArchDiagramMetrics`，例如 `_gbs` 带宽路径及相关命名参数。当前界面不会将 `UbRwStatistics` 的逐指令 UB 流量绘制为独立叠加层。

![存储负载拓扑图](assets/npusim-profiling-report-guide/memory-topology.png)

![全屏存储拓扑图](assets/npusim-profiling-report-guide/memory-topology-fullscreen.png)

<a id="11-pipelines-utilization-"></a>

### 11. 流水线利用率（Pipelines Utilization）✅

`PipesUtilization` 描述每个核心、组件和指令队列的忙碌时间。分析器合并选定指令的时间区间，再将区间并集长度除以核函数经过 tick 数；等待和标记指令按队列规则过滤。

CSV 保存百分比，`summary.json` 在 `pipe_utilization.pipeline_util_summary` 中将其转为比例并报告平均/最小/最大值。可选的 `per_core` 数组不包含显式核心 ID，映射应使用 CSV。`PipeUtilizationHist` 是跨核心、按队列和组件类型计算的平均值。最高平均利用率决定汇总中的主导流水线，但仅凭利用率不能确定瓶颈成因。

**相关表：** [PipesUtilization](#table-pipesutilization), [PipeUtilizationHist](#table-pipeutilizationhist), [ExecutedInstructions](#table-executedinstructions), [KernelInfo](#table-kernelinfo), [InstrQueueTypes](#table-instrqueuetypes), [CoreTypes](#table-coretypes).

[实现](https://gitcode.com/cann/npu-simulator/blob/master/npusim/prof/src/backend/analyzers/david/pipe_utilization_analyzer.py).

<a id="table-pipesutilization"></a>

#### PipesUtilization

数据库表。

每个核心、核心组件和队列分组一条汇总。先合并所选指令区间，再用并集长度除以核函数经过 tick 数。

| 字段 | SQLite 类型 | 含义 |
| --- | --- | --- |
| `CoreId` | `INTEGER` | 采集的核心标识符；存在 `CoreTypeId` 时应组合使用。 |
| `CoreTypeId` | `INTEGER` | 核心组件标识符，关联 `CoreTypes.CoreTypeId`。 |
| `InstrQueueTypeId` | `INTEGER` | 队列分组标识符，关联 `InstrQueueTypes.InstrQueueTypeId`。 |
| `PipeUtilization` | `REAL` | 流水线忙碌时间百分比，正常记录范围为 0–100；JSON 汇总将其换算为比例。 |

<a id="table-pipeutilizationhist"></a>

#### PipeUtilizationHist

数据库视图，导出为 CSV。

按队列名称和核心组件类型分组、跨采集核心 ID 的平均流水线利用率。

| 字段 | SQLite 类型 | 含义 |
| --- | --- | --- |
| `PipeName` | `VARCHAR(20)` | 来自 `InstrQueueTypes` 的队列/分组名称。 |
| `CoreName` | `VARCHAR(20)` | 来自 `CoreTypes` 的核心组件名称。 |
| `Utilization` | 未声明 | `PipesUtilization.PipeUtilization` 的算术平均值，单位为百分比。 |

**界面与截图**

侧栏 **Compute load analysis** 按 Emulate 的 **aic / aiv0 / aiv1** 分组展示 PIPE 占用条，优先使用 `PipeUtilizationHist`，否则使用 `PipesUtilization`。点击 **Details** 可打开当前 PIPE 表的可搜索 CSV 字段列表。

![计算负载分析](assets/npusim-profiling-report-guide/pipelines-compute-load.png)

![PIPE 字段详情](assets/npusim-profiling-report-guide/pipelines-compute-details.png)

<a id="1-instruction-execution-timeline-"></a>

### 1. 指令执行时间线（Instruction Execution Timeline）✅

指令时间线根据动态执行流生成。归档中的主轨迹文件命名为 `core_<id>_tracing_report_<chunk>.json`。元数据命名轨道，持续时间事件表示执行区间，流事件表示可用的同步关系。即使没有源码文件和静态反汇编，执行记录仍可包含 PC。

以下表提供指令流、时间和执行上下文，以及附加到各指令事件的参数，包括 DMA 处理字节数与布局、矩阵维度、fixpipe 模式和标记执行区域。向量利用率、bank 冲突等有独立功能章节的指标在对应章节中说明。

`--smart-pipes` 启用子队列分类并额外生成 `core_<id>_smart_pipe_report_<chunk>.json`，同时改变部分时间和单元活动计算。`IssueQueueUtilization.Util` 和 `ExecQueueUtilization.Util` 表示队列深度，不是百分比。

不提供目标文件的当前工作流不具备静态源码/汇编映射、调用栈增强和 warp 利用率报告。

**相关表：** [ExecutedInstructions](#table-executedinstructions), [DispatchTime](#table-dispatchtime), [SubQueueTypes](#table-subqueuetypes), [IssueQueueUtilization](#table-issuequeueutilization), [ExecQueueUtilization](#table-execqueueutilization), [PipeDependency](#table-pipedependency), [RegionNames](#table-regionnames), [Regions](#table-regions), [QueueFullEvents](#table-queuefullevents), [ICacheEvents](#table-icacheevents), [ICacheRefillEvents](#table-icacherefillevents), [SprWriteEvents](#table-sprwriteevents), [SprInfoPerInstr](#table-sprinfoperinstr), [UnitsUsageMetrics](#table-unitsusagemetrics), [KernelInfo](#table-kernelinfo), [CoreTypes](#table-coretypes), [InstrTypes](#table-instrtypes), [InstrQueueTypes](#table-instrqueuetypes), [AnalysisState](#table-analysisstate), [DmaMovProcessedBytes](#table-dmamovprocessedbytes), [DmaMovSimpleParams](#table-dmamovsimpleparams), [DmaMovMultiParams](#table-dmamovmultiparams), [DmaMovLoad2dParams](#table-dmamovload2dparams), [DmaMovLoad3dParams](#table-dmamovload3dparams), [DmaMovNdDmaParams](#table-dmamovnddmaparams), [MmadParams](#table-mmadparams), [FixpParams](#table-fixpparams).

[实现](https://gitcode.com/cann/npu-simulator/blob/master/npusim/prof/src/frontend/tracing/chrome_tracing_default.py).

<a id="table-executedinstructions"></a>

#### ExecutedInstructions

数据库表。

每行记录一次动态指令执行，是逐指令分析的核心关联对象。以下排除/分类字段属于采集器元数据，而非性能测量。

| 字段 | SQLite 类型 | 含义 |
| --- | --- | --- |
| `ExecInstrId` | `INTEGER` | 此次动态指令执行的标识符，供逐指令分析表引用。 |
| `SourceInstrAddr` | `INTEGER` | 采集执行流中的静态指令字节地址；源码/反汇编表为空时仍可存在。 |
| `ExecInstrTickStart` | `INTEGER` | 指令开始 tick。 |
| `ExecInstrTickEnd` | `INTEGER` | 指令结束 tick；减去开始值即为记录的持续时间。 |
| `ExecInstrName` | `VARCHAR(100)` | 采集的指令助记符。 |
| `ExecInstrParams` | `VARCHAR(100)` | 采集器格式的操作数/参数文本，不是结构化的 `ExtendParams` 对象。 |
| `InstrTypeId` | `INTEGER` | 指令流水线/类型标识符，关联 `InstrTypes.InstrTypeId`。 |
| `ExecInstrCoreId` | `INTEGER` | 此次执行的核心标识符；与 `CoreTypeId` 组合使用。 |
| `CoreTypeId` | `INTEGER` | 核心组件标识符，关联 `CoreTypes.CoreTypeId`。 |
| `ExtendParams` | `TEXT` | 语义指令参数的 JSON 对象。键随指令类型变化，缺失键表示不适用；见本参考开头链接的参数访问器。 |
| `SourceInstrEncoding` | `VARCHAR(24)` | 采集器提供时，以十六进制文本记录的指令编码。 |
| `ExecInstrIsWait` | `BOOLEAN` | 采集器的等待指令标志，编码为 0 或 1。 |
| `ExecInstrIsSynchronization` | `BOOLEAN` | 采集器的同步指令标志，编码为 0 或 1。 |
| `ExecInstrIsDurationExcluded` | `BOOLEAN` | 采集器标志：在适用的持续时间计算中排除此指令，编码为 0 或 1。 |
| `ExecInstrVfClass` | `INTEGER` | 采集器给出的 VF 角色分类码；应保留原码并结合生成数据的契约版本解释。 |
| `ExecInstrVfSimtClass` | `INTEGER` | 采集器给出的 SIMT VF 角色分类码；应保留原码并结合生成数据的契约版本解释。 |

<a id="table-dispatchtime"></a>

#### DispatchTime

数据库表。

动态指令的派发时间；执行开始/结束时间仍保存在 `ExecutedInstructions` 中。

| 字段 | SQLite 类型 | 含义 |
| --- | --- | --- |
| `ExecInstrId` | `INTEGER` | 动态指令标识符，关联 `ExecutedInstructions.ExecInstrId`。 |
| `DispatchTimeTick` | `INTEGER` | 指令派发到其流水线队列的 tick。 |

<a id="table-subqueuetypes"></a>

#### SubQueueTypes

数据库表。

为支持的流水线执行记录指定子队列阶段。

| 字段 | SQLite 类型 | 含义 |
| --- | --- | --- |
| `ExecInstrId` | `INTEGER` | 动态指令标识符，关联 `ExecutedInstructions.ExecInstrId`。 |
| `SubQueueType` | `INTEGER` | 当前分析器枚举中的子队列阶段码：1 为 EXEC，2 为 FLAG，3 为 PUSH_PB。 |

<a id="table-issuequeueutilization"></a>

#### IssueQueueUtilization

数据库表。

根据派发、开始和完成事件计算的、按核心/组件及指令流水线记录的队列深度状态变化。

| 字段 | SQLite 类型 | 含义 |
| --- | --- | --- |
| `Tick` | `INTEGER` | 记录该事件或状态的仿真器 tick。 |
| `Util` | `REAL` | 本次状态变化后发射队列中的指令数，不是利用率百分比。 |
| `CoreId` | `INTEGER` | 采集的核心标识符；存在 `CoreTypeId` 时应组合使用。 |
| `CoreTypeId` | `INTEGER` | 核心组件标识符，关联 `CoreTypes.CoreTypeId`。 |
| `InstrTypeId` | `INTEGER` | 指令流水线/类型标识符，关联 `InstrTypes.InstrTypeId`。 |

<a id="table-execqueueutilization"></a>

#### ExecQueueUtilization

数据库表。

根据派发、开始和完成事件计算的、按核心/组件及指令流水线记录的队列深度状态变化。

| 字段 | SQLite 类型 | 含义 |
| --- | --- | --- |
| `Tick` | `INTEGER` | 记录该事件或状态的仿真器 tick。 |
| `Util` | `REAL` | 本次状态变化后执行队列中的指令数，不是利用率百分比。 |
| `CoreId` | `INTEGER` | 采集的核心标识符；存在 `CoreTypeId` 时应组合使用。 |
| `CoreTypeId` | `INTEGER` | 核心组件标识符，关联 `CoreTypes.CoreTypeId`。 |
| `InstrTypeId` | `INTEGER` | 指令流水线/类型标识符，关联 `InstrTypes.InstrTypeId`。 |

<a id="table-pipedependency"></a>

#### PipeDependency

数据库表。

重建同步流的端点。应在对应上下文内按 `EventId` 配对，`ExecInstrId` 指定端点指令。

| 字段 | SQLite 类型 | 含义 |
| --- | --- | --- |
| `ExecInstrId` | `INTEGER` | 动态指令标识符，关联 `ExecutedInstructions.ExecInstrId`。 |
| `EventId` | `INTEGER` | 流端点共享的重建流标识符，不是其他事件表的主键引用。 |
| `EventName` | `VARCHAR(50)` | 可读的同步说明，例如消费流水线等待生产者事件。 |
| `FlowEnd` | `INTEGER` | 0 表示流起点，1 表示流终点。 |
| `CategoryId` | `INTEGER` | 依赖类别：当前枚举中，1 为 flag 同步，2 为块内同步，3 为缓冲区同步，4 为 FFTS 同步。 |

<a id="table-regionnames"></a>

#### RegionNames

数据库表。

重建执行区域的名称字典。

| 字段 | SQLite 类型 | 含义 |
| --- | --- | --- |
| `RegionNameId` | `INTEGER` | 区域名称标识符，关联 `RegionNames.RegionNameId`。 |
| `RegionName` | `VARCHAR(20)` | 区域标签，例如 VF 或标记代码区域的名称。 |

<a id="table-regions"></a>

#### Regions

数据库表。

根据采集标记重建并添加到指令轨迹的执行区间，仅在存在匹配的区域标记时生成。Scalar DFX 和 SIMD 自定义区域分析不需要目标文件；当前工作流未启用 SIMT 自定义区域分析。

| 字段 | SQLite 类型 | 含义 |
| --- | --- | --- |
| `RegionNameId` | `INTEGER` | 区域名称标识符，关联 `RegionNames.RegionNameId`。 |
| `RegionStart` | `INTEGER` | 区域开始 tick。 |
| `RegionEnd` | `INTEGER` | 区域结束 tick。 |
| `RegionCoreId` | `INTEGER` | 区域所属核心的标识符。 |
| `CoreTypeId` | `INTEGER` | 核心组件标识符，关联 `CoreTypes.CoreTypeId`。 |
| `RegionTypeId` | `INTEGER` | 区域分析器按其队列/分组枚举输出的区域分类码。 |
| `InstrQueueTypeId` | `INTEGER` | 队列分组标识符，关联 `InstrQueueTypes.InstrQueueTypeId`。 |
| `WarpId` | `INTEGER` | 关联执行区域或块内的 warp 标识符。 |

<a id="table-queuefullevents"></a>

#### QueueFullEvents

数据库表。

采集器提供的、与指令关联的队列满区间，与聚合的队列满停顿计数器不同。

| 字段 | SQLite 类型 | 含义 |
| --- | --- | --- |
| `EventId` | `INTEGER` | 此表内事件行的标识符。 |
| `ExecInstrId` | `INTEGER` | 动态指令标识符，关联 `ExecutedInstructions.ExecInstrId`。 |
| `CoreId` | `INTEGER` | 采集的核心标识符；存在 `CoreTypeId` 时应组合使用。 |
| `CoreTypeId` | `INTEGER` | 核心组件标识符，关联 `CoreTypes.CoreTypeId`。 |
| `EventBeginTick` | `INTEGER` | 事件开始时间，单位为仿真器 tick。 |
| `EventEndTick` | `INTEGER` | 事件结束时间，单位为仿真器 tick。 |

<a id="table-icacheevents"></a>

#### ICacheEvents

数据库表。

采集的指令缓存访问事件，缓存事件类型用于区分标量和向量取指上下文。

| 字段 | SQLite 类型 | 含义 |
| --- | --- | --- |
| `ICacheEventId` | `INTEGER` | 此指令缓存事件的标识符。 |
| `CoreId` | `INTEGER` | 采集的核心标识符；存在 `CoreTypeId` 时应组合使用。 |
| `CoreTypeId` | `INTEGER` | 核心组件标识符，关联 `CoreTypes.CoreTypeId`。 |
| `EventTimeTick` | `INTEGER` | 缓存访问的 tick。 |
| `SourceInstrAddr` | `INTEGER` | 采集执行流中的静态指令字节地址；源码/反汇编表为空时仍可存在。 |
| `EventSize` | `INTEGER` | 采集的缓存访问大小，单位为字节。 |
| `HitStatus` | `BOOLEAN` | 采集的命中标志：1 为命中，0 为未命中。 |
| `ICacheEventType` | `INTEGER` | 指令缓存事件上下文：当前枚举中，1 为标量，2 为向量。 |

<a id="table-icacherefillevents"></a>

#### ICacheRefillEvents

数据库表。

供汇总和轨迹报告使用的指令缓存重填区间。

| 字段 | SQLite 类型 | 含义 |
| --- | --- | --- |
| `EventId` | `INTEGER` | 此表内事件行的标识符。 |
| `SourceInstrAddr` | `INTEGER` | 采集执行流中的静态指令字节地址；源码/反汇编表为空时仍可存在。 |
| `ICacheEventType` | `INTEGER` | 指令缓存重填上下文：当前枚举中，1 为标量，2 为向量。 |
| `CacheLineSize` | `INTEGER` | 重填/缓存行大小，单位为字节。 |
| `CoreId` | `INTEGER` | 采集的核心标识符；存在 `CoreTypeId` 时应组合使用。 |
| `CoreTypeId` | `INTEGER` | 核心组件标识符，关联 `CoreTypes.CoreTypeId`。 |
| `EventBeginTick` | `INTEGER` | 事件开始时间，单位为仿真器 tick。 |
| `EventEndTick` | `INTEGER` | 事件结束时间，单位为仿真器 tick。 |

<a id="table-sprwriteevents"></a>

#### SprWriteEvents

数据库表。

采集器提供的、在某核心/组件 tick 上发生的专用寄存器写入。

| 字段 | SQLite 类型 | 含义 |
| --- | --- | --- |
| `CoreId` | `INTEGER` | 采集的核心标识符；存在 `CoreTypeId` 时应组合使用。 |
| `CoreTypeId` | `INTEGER` | 核心组件标识符，关联 `CoreTypes.CoreTypeId`。 |
| `EventTick` | `INTEGER` | 事件发生的仿真器 tick。 |
| `SprName` | `VARCHAR(20)` | 专用寄存器名称。 |
| `SprValue` | `VARCHAR(20)` | 采集的专用寄存器值文本，应保留其表示形式。 |

<a id="table-sprinfoperinstr"></a>

#### SprInfoPerInstr

数据库表。

寄存器状态分析关联到动态指令的专用寄存器值。

| 字段 | SQLite 类型 | 含义 |
| --- | --- | --- |
| `ExecInstrId` | `INTEGER` | 动态指令标识符，关联 `ExecutedInstructions.ExecInstrId`。 |
| `SprName` | `VARCHAR(20)` | 专用寄存器名称。 |
| `SprValue` | `VARCHAR(20)` | 采集的专用寄存器值文本，应保留其表示形式。 |

<a id="table-unitsusagemetrics"></a>

#### UnitsUsageMetrics

数据库表。

每个静态指令地址的执行单元覆盖情况。

| 字段 | SQLite 类型 | 含义 |
| --- | --- | --- |
| `SourceInstrAddr` | `INTEGER` | 采集执行流中的静态指令字节地址；源码/反汇编表为空时仍可存在。 |
| `UniqueSubCoresUsed` | `INTEGER` | 执行过此地址的不同核心/组件上下文数量。 |
| `UniqueWarpsUsed` | `INTEGER` | 计算时表示此地址的不同 warp 标识数量；当前分析器将该字段留为 NULL。 |

**指令参数**

以下表提供附加到轨迹中各指令事件的参数，通过 `ExecInstrId` 关联 `ExecutedInstructions`，覆盖 DMA 布局、处理字节数和传输率、矩阵维度及 fixpipe 模式。架构级分析也可聚合这些值。

突发和步长参数保留原始指令的单位；显式 `ProcessedBytes` 字段以字节计。DMA 的 `CacheHit` 记录分析器是否曾见过所选地址。部分 MMAD 和 fixpipe 字段当前仍为默认值，因此存在记录不代表恢复了全部硬件设置。

<a id="table-dmamovprocessedbytes"></a>

#### DmaMovProcessedBytes

数据库表。

逐指令传输量与速率。当前 DMA 分析器通过记忆见过的源地址记录 `CacheHit`；没有源地址时使用目标地址。

| 字段 | SQLite 类型 | 含义 |
| --- | --- | --- |
| `ExecInstrId` | `INTEGER` | 动态指令标识符，关联 `ExecutedInstructions.ExecInstrId`。 |
| `ProcessedBytes` | `INTEGER` | 对应分析计算的指令处理字节数。 |
| `MemoryTraffic` | `REAL` | `ProcessedBytes / instruction_duration_seconds / 2^30`；逐指令传输率，单位为二进制 GB/s，不是字节数。 |
| `CacheHit` | `BOOLEAN` | 此分析器实例曾见过所选地址则为 1，否则为 0；这是地址复用启发式，不是实测缓存命中。 |

<a id="table-dmamovsimpleparams"></a>

#### DmaMovSimpleParams

数据库表。

从支持的简单 DMA 指令中提取的突发和步长参数。

| 字段 | SQLite 类型 | 含义 |
| --- | --- | --- |
| `ExecInstrId` | `INTEGER` | 动态指令标识符，关联 `ExecutedInstructions.ExecInstrId`。 |
| `BurstLength` | `INTEGER` | 来自 `ExtendParams.burst_len` 的突发长度，单位由源指令定义。 |
| `BurstNumber` | `INTEGER` | 来自 `ExtendParams.burst_number` 的突发数量。 |
| `SrcStride` | `INTEGER` | 来自 `ExtendParams.src_stride` 的源步长，单位由源指令定义。 |
| `DstStride` | `INTEGER` | 来自 `ExtendParams.dst_stride` 的目标步长，单位由源指令定义。 |
| `SubBlockId` | `INTEGER` | 指令参数提供时的子块选择值。 |

<a id="table-dmamovmultiparams"></a>

#### DmaMovMultiParams

数据库表。

支持的多维 ND/DN-to-NZ DMA 指令的维度参数。

| 字段 | SQLite 类型 | 含义 |
| --- | --- | --- |
| `ExecInstrId` | `INTEGER` | 动态指令标识符，关联 `ExecutedInstructions.ExecInstrId`。 |
| `N` | `INTEGER` | 从 `ExtendParams.n` 复制的 N 维参数。 |
| `D` | `INTEGER` | 从 `ExtendParams.d` 复制的 D 维参数。 |

<a id="table-dmamovload2dparams"></a>

#### DmaMovLoad2dParams

数据库表。

支持的二维加载指令的起始坐标和步长参数。

| 字段 | SQLite 类型 | 含义 |
| --- | --- | --- |
| `ExecInstrId` | `INTEGER` | 动态指令标识符，关联 `ExecutedInstructions.ExecInstrId`。 |
| `MStartPosition` | `INTEGER` | 来自 `m_start_pos` 的 M 维起始位置。 |
| `KStartPosition` | `INTEGER` | 来自 `k_start_pos` 的 K 维起始位置。 |
| `MStep` | `INTEGER` | 来自 `m_step` 的 M 维步长/范围参数，单位由指令定义。 |
| `KStep` | `INTEGER` | 来自 `k_step` 的 K 维步长/范围参数，单位由指令定义。 |

<a id="table-dmamovload3dparams"></a>

#### DmaMovLoad3dParams

数据库表。

支持的三维加载指令的维度和目标描述符。

| 字段 | SQLite 类型 | 含义 |
| --- | --- | --- |
| `ExecInstrId` | `INTEGER` | 动态指令标识符，关联 `ExecutedInstructions.ExecInstrId`。 |
| `MStep` | `INTEGER` | 来自 `m_step` 的 M 维步长/范围参数，单位由指令定义。 |
| `KStep` | `INTEGER` | 来自 `k_step` 的 K 维步长/范围参数，单位由指令定义。 |
| `Dst` | `VARCHAR(100)` | 从 `ExtendParams.dst_mem` 复制的目标存储名称。 |

<a id="table-dmamovnddmaparams"></a>

#### DmaMovNdDmaParams

数据库表。

支持的 ND DMA 指令的循环和填充参数。这些值属于指令参数，不是经过时间指标。

| 字段 | SQLite 类型 | 含义 |
| --- | --- | --- |
| `ExecInstrId` | `INTEGER` | 动态指令标识符，关联 `ExecutedInstructions.ExecInstrId`。 |
| `Loop0Size` | `INTEGER` | 从 `ExtendParams.loop0_size` 复制的循环维度 0 大小。 |
| `Loop1Size` | `INTEGER` | 从 `ExtendParams.loop1_size` 复制的循环维度 1 大小。 |
| `Loop2Size` | `INTEGER` | 从 `ExtendParams.loop2_size` 复制的循环维度 2 大小。 |
| `Loop3Size` | `INTEGER` | 从 `ExtendParams.loop3_size` 复制的循环维度 3 大小。 |
| `Loop4Size` | `INTEGER` | 从 `ExtendParams.loop4_size` 复制的循环维度 4 大小。 |
| `Loop0LpSize` | `INTEGER` | 循环维度 0 的左侧填充大小。 |
| `Loop0RpSize` | `INTEGER` | 循环维度 0 的右侧填充大小。 |

<a id="table-mmadparams"></a>

#### MmadParams

数据库表。

逐条 MMAD/MMAD_MX 指令的矩阵参数。当前 Ascend950 分析器从 `ExtendParams` 填充维度、数据类型和字节数，部分其他列仍保留默认值。

| 字段 | SQLite 类型 | 含义 |
| --- | --- | --- |
| `ExecInstrId` | `INTEGER` | 动态指令标识符，关联 `ExecutedInstructions.ExecInstrId`。 |
| `M` | `INTEGER` | 矩阵运算的 M 维。 |
| `K` | `INTEGER` | 矩阵运算的 K 归约维。 |
| `N` | `INTEGER` | 矩阵运算的 N 维。 |
| `MatrixADtype` | `VARCHAR(16)` | 提供时的矩阵 A 数据类型。 |
| `MatrixBDtype` | `VARCHAR(16)` | 提供时的矩阵 B 数据类型。 |
| `MatrixCDtype` | `VARCHAR(16)` | 提供时的矩阵 C 数据类型。 |
| `EnabledMode` | `VARCHAR(16)` | 矩阵运算模式描述符；当前 Ascend950 分析器中为 NULL。 |
| `MatrixAL0AAddress` | `INTEGER` | 矩阵 A 在 L0A 中的地址；当前分析器写入 0，并非从输入恢复。 |
| `MatrixBL0BAddress` | `INTEGER` | 矩阵 B 在 L0B 中的地址；当前分析器写入 0。 |
| `MatrixCAddress` | `INTEGER` | 矩阵 C 地址；当前分析器写入 0。 |
| `HwChecksUnitFlag` | `BOOLEAN` | 硬件 unit-flag 检查设置；当前分析器中为 NULL。 |
| `HwSetsUnitFlag` | `BOOLEAN` | 硬件 unit-flag 设置项；当前分析器中为 NULL。 |
| `GEMVModeEnable` | `BOOLEAN` | GEMV 模式标志；当前分析器写入 false。 |
| `MatrixCInBiasTableBuffer` | `BOOLEAN` | 矩阵 C bias 缓冲区标志；当前分析器写入 false。 |
| `MatrixCInitVal` | `BOOLEAN` | 矩阵 C 初始化标志；当前分析器写入 false。 |
| `MatrixAProcessedBytes` | `INTEGER` | 语义参数中的矩阵 A 字节数；缺失时默认为 0。 |
| `MatrixBProcessedBytes` | `INTEGER` | 语义参数中的矩阵 B 字节数；缺失时默认为 0。 |
| `MatrixCProcessedBytes` | `INTEGER` | 语义参数中的矩阵 C 字节数；缺失时默认为 0。 |

<a id="table-fixpparams"></a>

#### FixpParams

数据库表。

逐条 fixpipe 指令的维度、转换模式和传输量。当前 Ascend950 分析器解码部分前置/后置模式，对不支持的旧参数保留默认值。

| 字段 | SQLite 类型 | 含义 |
| --- | --- | --- |
| `ExecInstrId` | `INTEGER` | 动态指令标识符，关联 `ExecutedInstructions.ExecInstrId`。 |
| `N` | `INTEGER` | fixpipe 操作的 N 维。 |
| `M` | `INTEGER` | fixpipe 操作的 M 维。 |
| `L2CacheCtrlMode` | `VARCHAR(50)` | L2 缓存控制模式描述符；当前分析器中为 NULL。 |
| `HwChecksUnitFlag` | `BOOLEAN` | 硬件 unit-flag 检查设置；当前分析器中为 false。 |
| `HwSetsUnitFlag` | `BOOLEAN` | 硬件 unit-flag 设置项；当前分析器中为 false。 |
| `PreQuantMode` | `VARCHAR(100)` | 从 `quant_pre` 解码的可读前置量化/转换模式；未知码显示为 `Unknown(code)`。 |
| `PreReluMode` | `VARCHAR(20)` | 从 `relu_pre` 解码的可读前置 ReLU 模式。 |
| `PreClipReluMode` | `VARCHAR(30)` | 从 `clip_pre` 解码的可读前置裁剪/ReLU 模式。 |
| `F32ChannelSplitEnable` | `BOOLEAN` | FP32 通道拆分标志；当前分析器中为 false。 |
| `PostClipReluMode` | `VARCHAR(30)` | 从 `clip_post` 解码的可读后置裁剪/ReLU 模式。 |
| `PostReluMode` | `VARCHAR(20)` | 从 `relu_post` 解码的可读后置 ReLU 模式。 |
| `NZ2NDEnable` | `BOOLEAN` | NZ-to-ND 布局转换标志；当前分析器中为 false。 |
| `NZ2DNEnable` | `BOOLEAN` | NZ-to-DN 布局转换标志；当前分析器中为 false。 |
| `C0PaddingEnable` | `BOOLEAN` | C0 填充标志；当前分析器中为 NULL。 |
| `DstMode` | `VARCHAR(50)` | 目标模式描述符；当前分析器中为 NULL。 |
| `DstUBMask` | `INTEGER` | 目标 UB 选择位掩码：bit 0 对应 AIV0，bit 1 对应 AIV1；当前分析器写入 0。 |
| `ProcessedBytes` | `INTEGER` | 语义参数中的输出字节数；缺失时默认为 0。 |

**界面与截图**

主要界面是泳道式 **Timeline**，提供层次化轨道（进程/核心/流水线）、Chrome trace 中的彩色持续时间事件、时间轴、搜索、缩放/适应窗口和可选测量模式。选择事件会打开底部详情面板，显示名称、开始、持续时间和结束时间。存在采样计数器时会显示概览计数器轨道。

![指令执行时间线](assets/npusim-profiling-report-guide/timeline.png)

<a id="7-simd-vf-pipelines-"></a>

### 7. SIMD VF 流水线（SIMD VF Pipelines）✅

按当前约定，SIMD VF 流水线将 `PUSHQ` 流水线上 `ExecInstrName` 以 `VF` 开头的指令分组。记录来自 `ExecutedInstructions`；通过 `ExecutedInstructions.InstrTypeId` 和 `InstrTypes.InstrTypeName` 解析流水线。

每条匹配记录提供核心/组件上下文、指令参数以及开始/结束 tick。`ExecInstrTickStart` 到 `ExecInstrTickEnd` 的区间表示流水线上记录的 VF 指令执行。

**相关表：** [ExecutedInstructions](#table-executedinstructions),
[InstrTypes](#table-instrtypes), [CoreTypes](#table-coretypes).

[时间线生成](https://gitcode.com/cann/npu-simulator/blob/master/npusim/prof/src/frontend/tracing/chrome_tracing_default.py).

**界面与截图**

VF 及相关向量指令以普通持续时间事件显示在泳道式 **Timeline** 中，通常位于 PUSHQ/向量执行轨道。选择事件可打开底部 **Details** 面板；Parameter 列出生产方附加到该指令的 `args` 键。

![时间线中的 SIMD VF 流水线](assets/npusim-profiling-report-guide/simd-vf-pipelines.png)

<a id="8-simd-ipc-"></a>

### 8. SIMD IPC ✅

使用 `--vec-ipc` 启用 VF IPC 分析器。普通单芯片 `npusim report` 路径会提供此后端标志。SIMD 包含标量、执行和加载/存储 IPC 分量，单位均为每周期指令数。

调用级 IPC、附加到内部指令的 IPC 和滑动窗口 IPC 属于不同范围。`--sliding-window-vec` 控制动态窗口，默认窗口为八条指令。`IPCAsmMetrics` 合并可用的 IPC 记录；即使不相关且依赖源码的 `AsmMetrics` 视图为空，此视图仍可有行。公共 IPC 视图也可包含标量和 SIMT 分量。

`summary.aiv_vector_instructions` 报告调用级 IPC 各分量的算术平均值。VF JSON 同样对每个推断函数组内的调用求平均；这些值不是按时长加权的核函数 IPC。`instr_profile` 描述组内最长调用，`variance_ratio` 是最大/最小时长之比，不是统计方差。

**相关表：** [VfIPC](#table-vfipc), [VfIPCInside](#table-vfipcinside), [VfIPCDynamic](#table-vfipcdynamic), [VfIPCDynamicView](#table-vfipcdynamicview), [IPCAsmMetrics](#table-ipcasmmetrics), [ExecutedInstructions](#table-executedinstructions), [KernelInfo](#table-kernelinfo), [InstrTypes](#table-instrtypes).

[实现](https://gitcode.com/cann/npu-simulator/blob/master/npusim/prof/src/backend/analyzers/david/vf_ipc_analyzer.py).

<a id="table-vfipc"></a>

#### VfIPC

数据库表。

附加到每次 SIMD VF 调用的 IPC 分量。内部指令表将上下文 IPC 与该指令关联，不表示额外的指令执行次数。

| 字段 | SQLite 类型 | 含义 |
| --- | --- | --- |
| `ExecInstrId` | `INTEGER` | 动态指令标识符，关联 `ExecutedInstructions.ExecInstrId`。 |
| `ScalarIPC` | `REAL` | 标量指令 IPC 分量，单位为每周期指令数。 |
| `ExecIPC` | `REAL` | 向量执行指令 IPC 分量，单位为每周期指令数。 |
| `LdStIPC` | `REAL` | 加载/存储指令 IPC 分量，单位为每周期指令数。 |

<a id="table-vfipcinside"></a>

#### VfIPCInside

数据库表。

附加到 SIMD VF 内部每条指令的 IPC 分量。内部指令表关联该指令的上下文 IPC，不表示额外的指令执行次数。

| 字段 | SQLite 类型 | 含义 |
| --- | --- | --- |
| `ExecInstrId` | `INTEGER` | 动态指令标识符，关联 `ExecutedInstructions.ExecInstrId`。 |
| `ScalarIPC` | `REAL` | 标量指令 IPC 分量，单位为每周期指令数。 |
| `ExecIPC` | `REAL` | 向量执行指令 IPC 分量，单位为每周期指令数。 |
| `LdStIPC` | `REAL` | 加载/存储指令 IPC 分量，单位为每周期指令数。 |

<a id="table-vfipcdynamic"></a>

#### VfIPCDynamic

数据库表。

与内部指令执行关联的窗口化 SIMD IPC 分量。

| 字段 | SQLite 类型 | 含义 |
| --- | --- | --- |
| `ExecInstrId` | `INTEGER` | 动态指令标识符，关联 `ExecutedInstructions.ExecInstrId`。 |
| `WindowStartTick` | `INTEGER` | IPC 分析窗口的开始 tick。 |
| `ScalarIPC` | `REAL` | 标量指令 IPC 分量，单位为每周期指令数。 |
| `ExecIPC` | `REAL` | 向量执行指令 IPC 分量，单位为每周期指令数。 |
| `LdStIPC` | `REAL` | 加载/存储指令 IPC 分量，单位为每周期指令数。 |

<a id="table-vfipcdynamicview"></a>

#### VfIPCDynamicView

数据库视图，导出为 CSV。

窗口化 SIMD IPC，核心 ID 和组件通过 `ExecutedInstructions` 解析；视图输出不包含指令 ID。

| 字段 | SQLite 类型 | 含义 |
| --- | --- | --- |
| `CoreId` | `INTEGER` | 采集的核心标识符；存在 `CoreTypeId` 时应组合使用。 |
| `CoreTypeId` | `INTEGER` | 核心组件标识符，关联 `CoreTypes.CoreTypeId`。 |
| `WindowStartTick` | `INTEGER` | IPC 分析窗口的开始 tick。 |
| `ScalarIPC` | `REAL` | 标量指令 IPC 分量，单位为每周期指令数。 |
| `ExecIPC` | `REAL` | 向量执行指令 IPC 分量，单位为每周期指令数。 |
| `LdStIPC` | `REAL` | 加载/存储指令 IPC 分量，单位为每周期指令数。 |

<a id="table-ipcasmmetrics"></a>

#### IPCAsmMetrics

数据库视图，导出为 CSV。

通过 `UNION ALL` 合并标量、SIMD 调用/内部和 SIMT 调用/内部记录的 IPC 视图。对某来源不适用的分量填入 0.0；这些零值由视图构造产生。

| 字段 | SQLite 类型 | 含义 |
| --- | --- | --- |
| `ExecInstrId` | `INTEGER` | 动态指令标识符，关联 `ExecutedInstructions.ExecInstrId`。 |
| `ScalarIPC` | `REAL` | 标量指令 IPC 分量，单位为每周期指令数。 |
| `ExecIPC` | 未声明 | 向量执行指令 IPC 分量，单位为每周期指令数。 |
| `LdStIPC` | 未声明 | 加载/存储指令 IPC 分量，单位为每周期指令数。 |
| `BranchIPC` | 未声明 | SIMT 分支指令 IPC 分量，单位为每周期指令数。 |

**界面与截图**

选择指令后，Chrome trace 事件携带的逐指令 IPC 分量显示在底部 **Details → Parameter** 中：`scalar_ipc`、`exec_ipc` 和 `load_store_ipc`，仅在生产方附加相应键时存在。其概念与 `VfIPC`/`VfIPCInside` 相同；Emulate 查看器不会根据这些 CSV 单独绘制 VF IPC 图表。

![事件详情中的 SIMD IPC](assets/npusim-profiling-report-guide/simd-ipc-details.png)

<a id="9-simd-vector-utilization-"></a>

### 9. SIMD 向量利用率（SIMD Vector Utilization）✅

对于支持的向量指令，`VectorUtilizations` 使用 `ExecutedInstructions.ExtendParams` 的语义字段 `processed_bytes`。当前利用率为 `ProcessedBytes / 256 * 100`，以默认 256 字节向量长度为基准；`ProcessedElements` 当前保留为 NULL。

此逐指令字节量指标不同于执行 IPC 和流水线忙碌时间。缺少语义处理字节数的指令不会纳入该分析。

**相关表：** [VectorUtilizations](#table-vectorutilizations), [ExecutedInstructions](#table-executedinstructions).

[实现](https://gitcode.com/cann/npu-simulator/blob/master/npusim/prof/src/backend/analyzers/vector_utilization_analyzer.py).

<a id="table-vectorutilizations"></a>

#### VectorUtilizations

数据库表。

支持的指令所处理的向量数据量。当前向量利用率基于语义字段 `processed_bytes`，`ProcessedElements` 保留为 NULL。

| 字段 | SQLite 类型 | 含义 |
| --- | --- | --- |
| `ExecInstrId` | `INTEGER` | 动态指令标识符，关联 `ExecutedInstructions.ExecInstrId`。 |
| `ProcessedBytes` | `INTEGER` | 对应分析计算的指令处理字节数。 |
| `ProcessedElements` | `INTEGER` | 可用时的处理元素数；当前分析器中为 NULL。 |
| `VectorUtilization` | `REAL` | 当前分析器中的 `ProcessedBytes / 256 * 100`，表示相对默认 256 字节向量长度的百分比。 |

**界面与截图**

对于支持的向量加载/存储指令，生产方在 Chrome trace 事件中写入 `vector_utilization`，通常还包含 `processed_bytes`。选择事件（如 `RV_VLD`/`RV_VST`）后，可在 **Details → Parameter** 查看这些字段。界面没有独立的向量利用率图表，`VectorUtilizations` CSV 仍可作为 Roofline/分析输入。

![事件详情中的 SIMD 向量利用率](assets/npusim-profiling-report-guide/simd-vector-utilization-details.png)

<a id="17-mte--memory-utilization-"></a>

### 17. MTE 与存储利用率（MTE & Memory Utilization）✅

`MemoryRWAccesses` 保存采集的访存事件，包括可选的访问大小与步长。启用 `--memory-utilization` 后，两项分析生成派生数据：

- `MemoryUtilizationStates` 根据从写入到读取的生命周期估计存储使用情况，每个跟踪地址按四字节计算。
- `MemoryHeatmapLayout` 定义每个缓冲区实例的空间网格，`MemoryHeatmapCells` 在该网格内汇总读写地址覆盖情况。

时间状态分析和热力图使用不同计数规则。热力图展开支持的范围与步长，计算地址覆盖，而不是原始字节数或事件数；它不表示活跃分配的峰值。

当前访存流可能只包含指令 ID 的低 32 位。这些分析在将访存事件关联到 [ExecutedInstructions](#table-executedinstructions) 以解析指令上下文时，会对 ID 进行掩码处理。

**相关表：** [MemoryRWAccesses](#table-memoryrwaccesses),
[MemoryUtilizationStates](#table-memoryutilizationstates),
[MemoryHeatmapLayout](#table-memoryheatmaplayout),
[MemoryHeatmapCells](#table-memoryheatmapcells).

[存储状态分析](https://gitcode.com/cann/npu-simulator/blob/master/npusim/prof/src/backend/analyzers/david/memory_utilization_analyzer.py),
[热力图分析](https://gitcode.com/cann/npu-simulator/blob/master/npusim/prof/src/backend/analyzers/david/memory_heatmap_analyzer.py).

<a id="table-memoryrwaccesses"></a>

#### MemoryRWAccesses

数据库表。

采集的访存记录。一行可表示一个范围或跨步访问，不一定是单个字。旧契约版本可能不包含 `Size` 和 `Step`。当前 helper 布局中，此表的指令 ID 只保留低 32 位，因此直接与完整 `ExecutedInstructions.ExecInstrId` 作等值关联不足以覆盖所有记录。

| 字段 | SQLite 类型 | 含义 |
| --- | --- | --- |
| `AccessedAddress` | `INTEGER` | 采集存储范围内的访问地址，单位为字节。 |
| `AccessMode` | `VARCHAR(1)` | 访问方向：`R` 为读，`W` 为写。 |
| `AccessTime` | `INTEGER` | 访存发生的仿真器 tick。 |
| `MemoryType` | `INTEGER` | 采集的存储范围标识：helper 中 1 为 UB，2 为 L0A，3 为 L0B，4 为 L0C，5 为 L1；不能将其解释为 `CoreTypeId`。 |
| `ExecInstrId` | `INTEGER` | 访存流中的所属指令标识符；当前热力图分析器通过指令 ID 的低 32 位匹配。无法匹配的整缓冲区事件不纳入流量热力图。 |
| `CoreId` | `INTEGER` | 访存流记录的核心标识符，可能始终为 0；热力图通过匹配的指令解析实际执行组件。 |
| `Size` | `INTEGER` | 访问数据的字节大小/数量。`Step` 大于 1 时，热力图将其解释为跨步触及的字节数量。大小缺失或非正时，该分析器按一字节处理。 |
| `Step` | `INTEGER` | 相邻触及地址之间的字节步长；热力图分析器将缺失或非正值视为 1。 |

<a id="table-memoryutilizationstates"></a>

#### MemoryUtilizationStates

数据库表。

以 `(CoreId, Tick, MemoryType)` 为键的缓冲区随时间使用状态。该表表示使用状态，热力图单元则聚合空间访问覆盖。

| 字段 | SQLite 类型 | 含义 |
| --- | --- | --- |
| `CoreId` | `INTEGER` | 采集的核心标识符；存在 `CoreTypeId` 时应组合使用。 |
| `Tick` | `INTEGER` | 记录该事件或状态的仿真器 tick。 |
| `UtilizedBytes` | `INTEGER` | 此 tick 的估计使用字节数。当前分析器使用匹配的写到读生命周期，每个跟踪地址按四字节计算，不像热力图那样展开 `Size`/`Step` 范围。 |
| `MemoryType` | `INTEGER` | 采集的存储范围标识：helper 中 1 为 UB，2 为 L0A，3 为 L0B，4 为 L0C，5 为 L1；不能将其解释为 `CoreTypeId`。 |

<a id="table-memoryheatmaplayout"></a>

#### MemoryHeatmapLayout

数据库表。

每个缓冲区实例一个空间网格，键为 `(CoreId, CoreTypeId, MemoryType)`；单元表使用相同关联键。

| 字段 | SQLite 类型 | 含义 |
| --- | --- | --- |
| `CoreId` | `INTEGER` | 此存储视图使用的核心 ID；当前单芯片 helper 存储范围使用 0。 |
| `CoreTypeId` | `INTEGER` | 通过 `CoreTypes` 解析的缓冲区所属组件，可能不同于发起访问的组件。 |
| `MemoryType` | `INTEGER` | 采集的存储范围标识：helper 中 1 为 UB，2 为 L0A，3 为 L0B，4 为 L0C，5 为 L1；不能将其解释为 `CoreTypeId`。 |
| `MemoryName` | `VARCHAR(20)` | 可读的缓冲区名称，如 UB、L1、L0A、L0B、L0C；未知范围使用 `TYPE_<id>`。 |
| `Width` | `INTEGER` | 网格宽度，单位为单元格。 |
| `Height` | `INTEGER` | 网格高度，单位为单元格。 |
| `CellSize` | `INTEGER` | 每个网格单元覆盖的地址跨度，单位为字节。 |
| `BaseAddress` | `INTEGER` | 网格表示的首个字节地址。 |
| `DeclaredSize` | `INTEGER` | 已知时的声明缓冲区容量，单位为字节。 |
| `OutsideDeclared` | `BOOLEAN` | 网格跟踪声明缓冲区窗口以外的访问时为 1，否则为 0。 |

<a id="table-memoryheatmapcells"></a>

#### MemoryHeatmapCells

数据库表。

每个被触及的单元格一行，通过核心 ID、所属组件和存储类型关联 `MemoryHeatmapLayout`。完整键还包含单元格行列号。

| 字段 | SQLite 类型 | 含义 |
| --- | --- | --- |
| `CoreId` | `INTEGER` | 匹配布局行的核心 ID。 |
| `CoreTypeId` | `INTEGER` | 匹配布局行的缓冲区所属组件 ID。 |
| `MemoryType` | `INTEGER` | 采集的存储范围标识：helper 中 1 为 UB，2 为 L0A，3 为 L0B，4 为 L0C，5 为 L1；不能将其解释为 `CoreTypeId`。 |
| `CellRow` | `INTEGER` | 网格中从 0 开始的行索引。 |
| `CellCol` | `INTEGER` | 网格中从 0 开始的列索引。 |
| `ReadAddresses` | `INTEGER` | 按分析器字/步长规则得到的单元格读地址覆盖计数，不是原始字节数或事件数。 |
| `WriteAddresses` | `INTEGER` | 按相同规则得到的单元格写地址覆盖计数。 |

热力图单元格的首字节地址为：

```text
BaseAddress + (CellRow * Width + CellCol) * CellSize
```

完整的覆盖计数和缓冲区归属规则见[存储热力图格式](https://gitcode.com/cann/npu-simulator/blob/master/npusim/prof/docs/memory_heatmap_format.md)。

**界面与截图**

Emulate 的 Memory load analysis 提供以下内容：

1. **Memory load analysis** 拓扑图，边上的带宽标签来自 `ArchDiagramMetrics`。
2. **Full screen** 拓扑叠加层中的 **Memory Utilization Heatmap**，由 `MemoryHeatmapLayout` 和 `MemoryHeatmapCells` 构建；仅有 L1 / UB / L0A / L0B / L0C 标签页，没有 L2 热力图。单元格着色表示**地址覆盖**：读写计数之和大于零时为 `withData`；生产方提供容量时显示 Total / Used / Free。
3. 拓扑界面的 **Details** 打开 `ArchDiagramMetrics` 的可搜索 CSV 字段列表，不是 Compute Memory L0/L1/L2/UB 详情 CSV。

`MemoryUtilizationStates` 不是此 Emulate 热力图的网格数据来源。

![存储拓扑图](assets/npusim-profiling-report-guide/memory-topology.png)

![带热力图的全屏存储拓扑图](assets/npusim-profiling-report-guide/memory-topology-fullscreen.png)

![存储 CSV 详情](assets/npusim-profiling-report-guide/memory-csv-details.png)

<a id="18-cube-utilization-"></a>

### 18. Cube 利用率（Cube Utilization）✅

CUBE 流水线忙碌时间由 `PipesUtilization` 的 CUBE 行表示。

**相关表：** [PipesUtilization](#table-pipesutilization).

[流水线利用率分析](https://gitcode.com/cann/npu-simulator/blob/master/npusim/prof/src/backend/analyzers/david/pipe_utilization_analyzer.py).

**界面与截图**

Cube 利用率与流水线利用率共用 **Compute load analysis** 的 PIPE 界面。CUBE 队列忙碌比例来自 **aic** 侧 `PipeUtilizationHist`/`PipesUtilization` 的 CUBE 行；Emulate 不使用 Compute `summary.jsonl` 的 cube 比率。

![计算负载分析中的 Cube 利用率](assets/npusim-profiling-report-guide/cube-utilization.png)

<a id="20-scalarvf-bubble-analysis-"></a>

### 20. Scalar/VF 气泡分析（Scalar/VF Bubble Analysis）✅

使用 `--bubble` 启用分析。分析器不需要目标文件，使用 `ExecutedInstructions` 和可用的 `ICacheEvents`。

对 AIC，选定主流水线为 CUBE；对向量组件则为 VECTOR。分析器找出该流水线的空档，并根据可用的标量、存储、同步和其他活动进行分类。它不会独立测量每一次标量停顿，空档原因及优化建议属于基于记录执行流的推断。

结果存储在 `TraceBubbles` 和 `TraceBubbleSummary`。存在报告数据时，报告器写入 `bubble_report_summary.json` 和 `bubble_report_detailed.json`；启用的主轨迹也会包含气泡事件。`TotalDurationUs` 是组件首条到末条指令的跨度，不是气泡持续时间之和。`SubtypeSummary` 是文本，不是 JSON。

**相关表：** [TraceBubbles](#table-tracebubbles), [TraceBubbleSummary](#table-tracebubblesummary), [ExecutedInstructions](#table-executedinstructions), [ICacheEvents](#table-icacheevents).

[实现](https://gitcode.com/cann/npu-simulator/blob/master/npusim/prof/src/backend/analyzers/david/trace_bubble_analyzer.py).

<a id="table-tracebubbles"></a>

#### TraceBubbles

数据库表。

每行表示选定主流水线中的一个推断空档。原因说明、可优化标志和迭代归属均为分析结果，不是原始停顿原因测量。

| 字段 | SQLite 类型 | 含义 |
| --- | --- | --- |
| `CoreId` | `INTEGER` | 采集的核心标识符；存在 `CoreTypeId` 时应组合使用。 |
| `CoreTypeId` | `INTEGER` | 核心组件标识符，关联 `CoreTypes.CoreTypeId`。 |
| `MainPipeline` | `TEXT` | 为气泡分析选定的主流水线。 |
| `SubType` | `TEXT` | 气泡分析给出的详细空档分类。 |
| `Category` | `TEXT` | 气泡分析给出的较粗粒度空档类别。 |
| `TickStart` | `INTEGER` | 记录区间的开始时间，单位为仿真器 tick。 |
| `TickEnd` | `INTEGER` | 记录区间的结束时间，单位为仿真器 tick。 |
| `GapTicks` | `INTEGER` | 空档持续时间，单位为仿真器 tick。 |
| `GapUs` | `REAL` | 换算为微秒的空档持续时间。 |
| `Reason` | `TEXT` | 分析器赋予空档的原因说明；不可用时可为 NULL。 |
| `Optimizable` | `INTEGER` | 分析器标识的潜在可优化空档标志，编码为 0 或 1。 |
| `OptimizationHint` | `TEXT` | 可用时的空档优化建议。 |
| `WaitedPipeline` | `TEXT` | 可识别时，推断此空档正在等待的流水线。 |
| `IterationIndex` | `INTEGER` | 可推断时，关联的迭代索引。 |

<a id="table-tracebubblesummary"></a>

#### TraceBubbleSummary

数据库表。

按核心/组件和选定主流水线聚合的空档统计。`TotalDurationUs` 是所记录的核心/组件执行跨度，不是全部空档持续时间之和。

| 字段 | SQLite 类型 | 含义 |
| --- | --- | --- |
| `CoreId` | `INTEGER` | 采集的核心标识符；存在 `CoreTypeId` 时应组合使用。 |
| `CoreTypeId` | `INTEGER` | 核心组件标识符，关联 `CoreTypes.CoreTypeId`。 |
| `MainPipeline` | `TEXT` | 为气泡分析选定的主流水线。 |
| `TotalDurationUs` | `REAL` | 被分析核心/组件从首条到末条指令的跨度，换算为微秒；不是空档持续时间之和。 |
| `BubbleCount` | `INTEGER` | 此核心/组件及主流水线检测到的空档数量。 |
| `TopBottleneck` | `TEXT` | 存在空档时，累计空档持续时间最大的类别。 |
| `SubtypeSummary` | `TEXT` | 按计数降序排列、逗号分隔的 `subtype:count` 条目；该字段是文本，不是 JSON。 |

**界面与截图**

`--bubble` 生成报告数据后，气泡区间以普通持续时间事件显示在专用泳道上，如 `AIC_BUBBLES`、`AIV0_BUBBLES` 和 `AIV1_BUBBLES`。选择 `BUBBLE` 事件会打开底部 **Details** 面板；Parameter 显示生产方字段，包括 `main_pipeline`、`sub_type`、`category`、`reason`、`optimizable`、`optimization_hint`、`tick_start` 和 `tick_end`，即 `TraceBubbles` 的 Chrome trace 表示。

![时间线中的 Scalar/VF 空泡分析](assets/npusim-profiling-report-guide/bubble-analysis.png)

<a id="performance-hints"></a>

## 性能提示

核函数级规则可以直接读取执行表和分析表。普通指令级/源码级规则依赖当前工作流中不可用的 `AsmMetrics` 映射，因此存在指标不代表一定产生提示。性能提示是分析建议，不保证优化一定有效。

<a id="shared-hint-tables"></a>

### 共享提示表

`HintTypes` 标识规则并记录执行状态，`HintMessages` 保存消息，`KernelHints` 将提示附加到整个核函数，`KernelHintsView` 关联出可读结果。以下已交付的性能提示共享这些表。

规则执行成功不代表满足触发条件或保存了消息。即使指令/源码提示表为空，仍可能产生核函数级提示。[AnalysisState](#table-analysisstate) 独立记录为规则生成输入指标的各分析状态。

<a id="table-hinttypes"></a>

#### HintTypes

数据库表。

提示规则字典及其执行状态。

| 字段 | SQLite 类型 | 含义 |
| --- | --- | --- |
| `HintTypeId` | `INTEGER` | 提示规则标识符，关联 `HintTypes.HintTypeId`。 |
| `HintTypeName` | `VARCHAR(70)` | 诊断规则名称。 |
| `HintPassed` | `BOOLEAN` | 规则成功完成为 1，否则为 0；不表示没有产生提示。 |

<a id="table-hintmessages"></a>

#### HintMessages

数据库表。

可读诊断消息字典。

| 字段 | SQLite 类型 | 含义 |
| --- | --- | --- |
| `HintMsgId` | `INTEGER` | 消息标识符，关联 `HintMessages.HintMsgId`。 |
| `HintMsgText` | `VARCHAR(500)` | 可读的诊断或优化建议。 |

<a id="table-kernelhints"></a>

#### KernelHints

数据库表。

将消息和规则附加到整个核函数。

| 字段 | SQLite 类型 | 含义 |
| --- | --- | --- |
| `HintId` | `INTEGER` | 此表内提示关联行的标识符。 |
| `HintTypeId` | `INTEGER` | 提示规则标识符，关联 `HintTypes.HintTypeId`。 |
| `HintMsgId` | `INTEGER` | 消息标识符，关联 `HintMessages.HintMsgId`。 |

<a id="table-kernelhintsview"></a>

#### KernelHintsView

数据库视图，导出为 CSV。

带规则 ID 的核函数提示消息；当前 SQL 按消息 ID 分组。

| 字段 | SQLite 类型 | 含义 |
| --- | --- | --- |
| `HintTypeId` | `INTEGER` | 提示规则标识符，关联 `HintTypes.HintTypeId`。 |
| `HintMsgText` | `VARCHAR(500)` | 可读的诊断或优化建议。 |

**界面与截图**

已产生的核函数、指令和源码行提示显示在昇腾报告查看器的 **Performance hints**（性能提示）面板中。显示行关联 `HintTypes`、`HintMessages` 与附加表 `KernelHints`、`InstructionHints`、`SourceLineHints`。以下各规则共用此界面，只要规则产生了可关联的消息行，就能在界面中显示。

![性能提示面板](assets/npusim-profiling-report-guide/performance-hints.png)

<a id="11-small-grid-"></a>

### 1.1. 小规模启动（Small Grid）✅

此核函数级规则统计 `ExecutedInstructions` 中不同物理核心 ID 的数量，并与配置的架构最大核心数比较。当前实现中，使用核心数不超过可用核心数一半时会产生提示；不依赖静态源码映射。

结果使用前述共享提示表，不创建独立的 `SmallGrid` 结果表。

**相关表：** [ExecutedInstructions](#table-executedinstructions),
[KernelInfo](#table-kernelinfo), [HintTypes](#table-hinttypes),
[HintMessages](#table-hintmessages), [KernelHints](#table-kernelhints),
[KernelHintsView](#table-kernelhintsview).

[实现](https://gitcode.com/cann/npu-simulator/blob/master/npusim/prof/src/backend/hints/small_grid_hint.py).

**界面与截图**

Small Grid 规则产生核函数提示时，消息显示在前述共享 **Performance hints** 面板中。

![性能提示面板](assets/npusim-profiling-report-guide/performance-hints.png)

<a id="13-tail-effect-"></a>

### 1.3. 尾效应（Tail Effect）✅

两项核函数级规则比较记录的执行跨度：

- 核间尾效应：按核心 ID 对 `ExecutedInstructions` 分组。
- 核内尾效应：按核心 ID 和组件类型分组。

每个跨度为 `MAX(end_tick) - MIN(start_tick)`。规则按 `(longest - shortest) / longest` 及配置的触发阈值比较参与统计的最长与最短跨度。跨度包含内部空档；不同上下文不足或相关分母非正时，无法得到有意义的比较。

消息使用共享核函数提示表，不创建独立的尾效应表。此计算与源码/调试映射无关。

**相关表：** [ExecutedInstructions](#table-executedinstructions), [CoreTypes](#table-coretypes), [HintTypes](#table-hinttypes), [HintMessages](#table-hintmessages), [KernelHints](#table-kernelhints), [KernelHintsView](#table-kernelhintsview).

[实现](https://gitcode.com/cann/npu-simulator/blob/master/npusim/prof/src/backend/hints/tail_effect_inter_core_hint.py).

**界面与截图**

核间或核内 Tail Effect 规则产生核函数提示时，消息显示在前述共享 **Performance hints** 面板中。

![性能提示面板](assets/npusim-profiling-report-guide/performance-hints.png)

<a id="312-low-simd-ipc-"></a>

### 3.1.2. 低 SIMD IPC（Low SIMD IPC）✅

此核函数级规则读取 `VfIPC.ExecIPC`，对可用调用级值求算术平均并保留四位小数；平均值低于当前每周期 0.5 条指令的阈值时产生提示。没有记录或没有可用 IPC 值时不产生提示。

使用 `--vec-ipc` 启用输入所需的 VF IPC 分析；仅注册提示规则不会生成 VF IPC 数据。结果使用共享核函数提示表，不依赖 `AsmMetrics`，也没有独立的低 IPC 结果表。

**相关表：** [VfIPC](#table-vfipc), [HintTypes](#table-hinttypes), [HintMessages](#table-hintmessages), [KernelHints](#table-kernelhints), [KernelHintsView](#table-kernelhintsview).

[实现](https://gitcode.com/cann/npu-simulator/blob/master/npusim/prof/src/backend/hints/low_vec_ipc_hint.py).

**界面与截图**

Low SIMD IPC 规则根据 `VfIPC.ExecIPC` 产生核函数提示时，消息显示在前述共享 **Performance hints** 面板中。

![性能提示面板](assets/npusim-profiling-report-guide/performance-hints.png)

<a id="313-vf-pmu-based-hints-"></a>

### 3.1.3. 基于 VF PMU 的提示（VF PMU Based Hints）✅

基于 VF PMU 的提示已在 Blue Zone 可用。采集的 PMU 数据和派生指标支持生成核函数级诊断，并显示在共享 **Performance hints** 面板中。

此功能涵盖基于 VF PMU 采集快照计算合成计数器后生成的核函数级提示。使用 `--simd-perf` 启用合成指标分析；采集记录必须已包含所需原始 PMU 计数器。注册提示规则不会自动启用采集或运行该分析。

`VfPMUMetrics` 定义原始计数器名称，`VfPMUValues` 保存累积快照。子核原始视图采用最后一次快照；逐 VF 增量视图减去前一次快照，首次以零为基准。不能将累积快照当作独立工作量相加。

合成指标定义、数值和关联视图属于不同对象，公式决定其单位、范围和归一化方式。缺失的原始计数器可能按零参与计算；最优槽位分母非正时不生成 top-down 指标。同一父项的硬件分解与指令分解是两种替代视角，不能相加；部分残差可能为负。

诊断通过 `HintMessages` 和 `KernelHints` 附加到核函数，可读结果位于 `KernelHintsView`。以下子核和逐 VF 表描述底层 PMU 测量范围；本功能所述提示本身为核函数级。

**相关表：** [VfPMUMetrics](#table-vfpmumetrics), [VfPMUValues](#table-vfpmuvalues), [VfPMUSummary](#table-vfpmusummary), [VfPMUViewPerSubcore](#table-vfpmuviewpersubcore), [VfPMUDeltasViewPerVf](#table-vfpmudeltasviewpervf), [VfPMUSynthTypes](#table-vfpmusynthtypes), [VfPMUSynthValuesPerSubcore](#table-vfpmusynthvaluespersubcore), [VfPMUSynthValuesPerVf](#table-vfpmusynthvaluespervf), [VfPMUSynthViewPerSubcore](#table-vfpmusynthviewpersubcore), [VfPMUSynthViewPerVf](#table-vfpmusynthviewpervf), [HintTypes](#table-hinttypes), [HintMessages](#table-hintmessages), [KernelHints](#table-kernelhints), [KernelHintsView](#table-kernelhintsview).

[实现](https://gitcode.com/cann/npu-simulator/blob/master/npusim/prof/src/backend/hints/vf_pmu_hint_utils.py).

<a id="table-vfpmumetrics"></a>

#### VfPMUMetrics

数据库表。

原始 VF PMU 指标名称字典。

| 字段 | SQLite 类型 | 含义 |
| --- | --- | --- |
| `MetricId` | `INTEGER` | 原始 PMU 指标标识符，关联 `VfPMUMetrics.MetricId`。 |
| `MetricName` | `VARCHAR(50)` | 来自 `VfPMUMetrics` 的原始 PMU 计数器名称。 |

<a id="table-vfpmuvalues"></a>

#### VfPMUValues

数据库表。

每个核心/组件、VF 序列 ID 和指标 ID 对应一个累积原始快照。不能跨 VF ID 累加快照来计算总活动量。

| 字段 | SQLite 类型 | 含义 |
| --- | --- | --- |
| `CoreId` | `INTEGER` | 采集的核心标识符；存在 `CoreTypeId` 时应组合使用。 |
| `CoreTypeId` | `INTEGER` | 核心组件标识符，关联 `CoreTypes.CoreTypeId`。 |
| `VfId` | `INTEGER` | 此核心/组件的 PMU 流中 VF 序列标识符，不是 VF 报告 JSON 中排序后的 ID。 |
| `MetricId` | `INTEGER` | 原始 PMU 指标标识符，关联 `VfPMUMetrics.MetricId`。 |
| `MetricValue` | `INTEGER` | 采集的累积原始计数器值，单位取决于计数器名称。 |

<a id="table-vfpmusummary"></a>

#### VfPMUSummary

数据库表。

采集器为每个 VF PMU 快照提供的 tick 总数；kernel/system 的区分由生成 PMU 流的一方定义。

| 字段 | SQLite 类型 | 含义 |
| --- | --- | --- |
| `CoreId` | `INTEGER` | 采集的核心标识符；存在 `CoreTypeId` 时应组合使用。 |
| `CoreTypeId` | `INTEGER` | 核心组件标识符，关联 `CoreTypes.CoreTypeId`。 |
| `VfId` | `INTEGER` | 此核心/组件的 PMU 流中 VF 序列标识符，不是 VF 报告 JSON 中排序后的 ID。 |
| `VfKernelTicks` | `INTEGER` | 该快照记录的 VF kernel tick 计数器。 |
| `VfSystemTicks` | `INTEGER` | 该快照记录的 VF system tick 计数器。 |

<a id="table-vfpmuviewpersubcore"></a>

#### VfPMUViewPerSubcore

数据库视图，导出为 CSV。

每个核心/组件的最后一条累积快照，按该核心/组件的最大 VF ID 选择。指标名称由 `VfPMUMetrics` 关联。

| 字段 | SQLite 类型 | 含义 |
| --- | --- | --- |
| `CoreId` | `INTEGER` | 采集的核心标识符；存在 `CoreTypeId` 时应组合使用。 |
| `CoreTypeId` | `INTEGER` | 核心组件标识符，关联 `CoreTypes.CoreTypeId`。 |
| `MetricId` | `INTEGER` | 原始 PMU 指标标识符，关联 `VfPMUMetrics.MetricId`。 |
| `MetricName` | `VARCHAR(50)` | 来自 `VfPMUMetrics` 的原始 PMU 计数器名称。 |
| `MetricValue` | `INTEGER` | 采集的累积原始计数器值，单位取决于计数器名称。 |

<a id="table-vfpmudeltasviewpervf"></a>

#### VfPMUDeltasViewPerVf

数据库视图，导出为 CSV。

逐 VF 原始计数器增量：同一核心/组件、同一指标的当前快照减去前一快照，首个快照减零。

| 字段 | SQLite 类型 | 含义 |
| --- | --- | --- |
| `CoreId` | `INTEGER` | 采集的核心标识符；存在 `CoreTypeId` 时应组合使用。 |
| `CoreTypeId` | `INTEGER` | 核心组件标识符，关联 `CoreTypes.CoreTypeId`。 |
| `VfId` | `INTEGER` | 此核心/组件的 PMU 流中 VF 序列标识符，不是 VF 报告 JSON 中排序后的 ID。 |
| `MetricId` | `INTEGER` | 原始 PMU 指标标识符，关联 `VfPMUMetrics.MetricId`。 |
| `MetricName` | `VARCHAR(50)` | 来自 `VfPMUMetrics` 的原始 PMU 计数器名称。 |
| `MetricDelta` | 未声明 | 此 VF 序列条目的计数器增量，单位与原始计数器相同。 |

<a id="table-vfpmusynthtypes"></a>

#### VfPMUSynthTypes

数据库表。

包含父子层级和持久化范围的合成指标字典。NULL 父项有其含义；ID 是字典键，不能作为可跨归档比较的数值。

| 字段 | SQLite 类型 | 含义 |
| --- | --- | --- |
| `SynthId` | `INTEGER` | 合成指标标识符，关联 `VfPMUSynthTypes.SynthId`。 |
| `SynthName` | `VARCHAR(64)` | 带 `syn_c_` 前缀的合成指标名称。 |
| `SynthParentId` | `INTEGER` | 父合成指标标识符；根节点或没有父项的中间项为 NULL。 |
| `SynthLevel` | `INTEGER` | 层级：0 为中间计数器，1 及以上为 top-down 层级节点。 |
| `SynthScope` | `INTEGER` | 范围位掩码：1 为子核，2 为 VF，3 为两者。 |

<a id="table-vfpmusynthvaluespersubcore"></a>

#### VfPMUSynthValuesPerSubcore

数据库表。

以 `(CoreId, CoreTypeId, SynthId)` 为键的计算指标值。

| 字段 | SQLite 类型 | 含义 |
| --- | --- | --- |
| `CoreId` | `INTEGER` | 采集的核心标识符；存在 `CoreTypeId` 时应组合使用。 |
| `CoreTypeId` | `INTEGER` | 核心组件标识符，关联 `CoreTypes.CoreTypeId`。 |
| `SynthId` | `INTEGER` | 合成指标标识符，关联 `VfPMUSynthTypes.SynthId`。 |
| `SynthValue` | `REAL` | 计算的指标值，单位及归一化方式由 `SynthName` 对应公式决定。 |

<a id="table-vfpmusynthvaluespervf"></a>

#### VfPMUSynthValuesPerVf

数据库表。

以 `(CoreId, CoreTypeId, VfId, SynthId)` 为键的计算指标值。

| 字段 | SQLite 类型 | 含义 |
| --- | --- | --- |
| `CoreId` | `INTEGER` | 采集的核心标识符；存在 `CoreTypeId` 时应组合使用。 |
| `CoreTypeId` | `INTEGER` | 核心组件标识符，关联 `CoreTypes.CoreTypeId`。 |
| `VfId` | `INTEGER` | 此核心/组件的 PMU 流中 VF 序列标识符，不是 VF 报告 JSON 中排序后的 ID。 |
| `SynthId` | `INTEGER` | 合成指标标识符，关联 `VfPMUSynthTypes.SynthId`。 |
| `SynthValue` | `REAL` | 计算的指标值，单位及归一化方式由 `SynthName` 对应公式决定。 |

<a id="table-vfpmusynthviewpersubcore"></a>

#### VfPMUSynthViewPerSubcore

数据库视图，导出为 CSV。

将子核合成值与指标名称、父名称和层级关联；范围标志仍位于 `VfPMUSynthTypes`。

| 字段 | SQLite 类型 | 含义 |
| --- | --- | --- |
| `CoreId` | `INTEGER` | 采集的核心标识符；存在 `CoreTypeId` 时应组合使用。 |
| `CoreTypeId` | `INTEGER` | 核心组件标识符，关联 `CoreTypes.CoreTypeId`。 |
| `SynthId` | `INTEGER` | 合成指标标识符，关联 `VfPMUSynthTypes.SynthId`。 |
| `SynthName` | `VARCHAR(64)` | 带 `syn_c_` 前缀的合成指标名称。 |
| `SynthParentId` | `INTEGER` | 父合成指标标识符；根节点或没有父项的中间项为 NULL。 |
| `SynthParentName` | `VARCHAR(64)` | 通过 `VfPMUSynthTypes` 解析的父合成指标名称；未定义父项时为 NULL。 |
| `SynthLevel` | `INTEGER` | 层级：0 为中间计数器，1 及以上为 top-down 层级节点。 |
| `SynthValue` | `REAL` | 计算的指标值，单位及归一化方式由 `SynthName` 对应公式决定。 |

<a id="table-vfpmusynthviewpervf"></a>

#### VfPMUSynthViewPerVf

数据库视图，导出为 CSV。

将逐 VF 合成值与指标名称、父名称和层级关联；范围标志仍位于 `VfPMUSynthTypes`。

| 字段 | SQLite 类型 | 含义 |
| --- | --- | --- |
| `CoreId` | `INTEGER` | 采集的核心标识符；存在 `CoreTypeId` 时应组合使用。 |
| `CoreTypeId` | `INTEGER` | 核心组件标识符，关联 `CoreTypes.CoreTypeId`。 |
| `VfId` | `INTEGER` | 此核心/组件的 PMU 流中 VF 序列标识符，不是 VF 报告 JSON 中排序后的 ID。 |
| `SynthId` | `INTEGER` | 合成指标标识符，关联 `VfPMUSynthTypes.SynthId`。 |
| `SynthName` | `VARCHAR(64)` | 带 `syn_c_` 前缀的合成指标名称。 |
| `SynthParentId` | `INTEGER` | 父合成指标标识符；根节点或没有父项的中间项为 NULL。 |
| `SynthParentName` | `VARCHAR(64)` | 通过 `VfPMUSynthTypes` 解析的父合成指标名称；未定义父项时为 NULL。 |
| `SynthLevel` | `INTEGER` | 层级：0 为中间计数器，1 及以上为 top-down 层级节点。 |
| `SynthValue` | `REAL` | 计算的指标值，单位及归一化方式由 `SynthName` 对应公式决定。 |

规则族覆盖瓶颈分类、寄存器压力、取指停顿、依赖、存储屏障、向量功能单元冲突、队列压力、执行队列不均衡、UB 带宽和 gather/scatter 停顿。具体公式与阈值见 [PMU 指标定义](https://gitcode.com/cann/npu-simulator/blob/master/npusim/prof/src/backend/analyzers/vf_pmu/metrics.py) 和 [PMU 提示辅助实现](https://gitcode.com/cann/npu-simulator/blob/master/npusim/prof/src/backend/hints/vf_pmu_hint_utils.py)。

**界面与截图**

基于 VF PMU 的核函数规则产生提示时，消息显示在前述共享 **Performance hints** 面板中。

![性能提示面板](assets/npusim-profiling-report-guide/performance-hints.png)
