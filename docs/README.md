# 项目文档

## 目录说明

关键目录结构如下：

```text
docs
├── assets                     # 图片资源目录
├── design-docs                # 设计与实现规范目录（面向插件维护者）
│   └── README.md              # 设计文档索引
├── user_guide.md              # 插件使用操作文档
├── matmul_tensor_api_pipeline_opt.md  # 最佳实践：Matmul算子流水优化
├── add_performance_tuning.md   # 最佳实践：Add算子性能调优
└── README.md
```

## 文档说明

为方便开发者快速熟悉本项目，可按需获取对应文档，文档内容包括：

| 文档 | 面向对象 | 内容介绍 |
|---|---|---|
| [NPUSim 性能分析报告指南（已交付功能，英文版）](./npusim-profiling-report-guide.md) | 使用本插件查看 `.npu-rep` 报告的开发者。 | 已交付功能、报告数据表和界面截图的英文版。 |
| [NPUSim 性能分析报告指南（已交付功能）](./npusim-profiling-report-guide-zh.md) | 使用本插件查看 `.npu-rep` 报告的开发者。 | 介绍当前已交付的性能分析功能、报告数据表和界面截图。 |
| [使用操作文档](./user_guide.md) | 使用本插件进行Ascend C算子开发的开发者。 | 介绍插件的环境准备，以及算子工程创建、代码开发、编译部署与运行、算子调试、异常检测、性能分析的完整使用流程。 |
| [设计文档索引](./design-docs/README.md) | 插件维护者与代码贡献者。 | 插件设计与实现规范索引，覆盖环境规格、编译运行调试集成、异常检测、性能分析、算子工程生成等模块。 |
| [Matmul算子流水优化最佳实践](./matmul_tensor_api_pipeline_opt.md) | 使用本插件进行Ascend C算子开发并进行性能调优的开发者。 | 以Matmul算子为例，介绍基于npu-compute性能数据（PipeUtilization、PipeTrace、Memory）定位流水瓶颈的方法，以及通过多基本块搬运与Double Buffer完成算子流水优化的完整过程。 |
| [Add算子性能调优最佳实践](./add_performance_tuning.md) | 使用本插件进行Ascend C算子开发并进行性能调优的开发者。 | 以Add算子为例，结合插件性能报告，介绍向量化、多核切分、大块搬运、双缓冲及L2 Cache bypass的核心逻辑与优化效果。 |

## 附录

除了上述系统性介绍的相关文档外，您还可以根据实际场景和开发阶段，有选择性地快速了解插件所集成的CANN工具链资料。

- 工具链文档
  - [mssanitizer使用文档](https://gitcode.com/Ascend/mssanitizer/blob/master/docs/zh/user_guide/mssanitizer_user_guide.md)
  - [npu-check用户手册](https://gitcode.com/cann/asc-tools/blob/master/docs/zh/06_npu_compute.md)
  - [npu-compute使用文档](https://gitcode.com/cann/asc-tools/blob/master/docs/zh/06_npu_compute.md)
  - [msopprof使用文档](https://gitcode.com/Ascend/msopprof/blob/master/docs/zh/user_guide/msopprof_user_guide.md)
- 相关仓库
  - [算子样例仓ops-math](https://gitcode.com/cann/ops-math)
  - [插件发布仓](https://gitcode.com/opdevtools/plugin_release/releases)
  - 问题反馈：[asc-vscode](https://gitcode.com/cann/asc-vscode/issues)（推荐）或[plugin_release](https://gitcode.com/opdevtools/plugin_release/issues)
