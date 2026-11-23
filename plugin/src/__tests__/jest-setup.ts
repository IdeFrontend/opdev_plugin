/**
 * Copyright (c) 2025 Huawei Technologies Co., Ltd.
 * This program is free software, you can redistribute it and/or modify it under the terms and conditions of
 * CANN Open Software License Agreement Version 2.0 (the "License").
 * Please refer to the License for details. You may not use this file except in compliance with the License.
 * THIS SOFTWARE IS PROVIDED ON AN "AS IS" BASIS, WITHOUT WARRANTIES OF ANY KIND, EITHER EXPRESS OR IMPLIED,
 * INCLUDING BUT NOT LIMITED TO NON-INFRINGEMENT, MERCHANTABILITY, OR FITNESS FOR A PARTICULAR PURPOSE.
 * See LICENSE in the root of the software repository for the full text of the License.
 */
jest.mock('@plugin/helpers/output-channel', () => ({
  appendLog: jest.fn(),
  getHuaweiOpDevtoolsOutputChannel: jest.fn(() => ({
    appendLine: jest.fn(),
    show: jest.fn(),
    dispose: jest.fn(),
  })),
  getOperatorToolOutputChannel: jest.fn(() => ({
    append: jest.fn(),
    appendLine: jest.fn(),
    show: jest.fn(),
    clear: jest.fn(),
  })),
}));

jest.mock('@vscode/extension-telemetry', () => ({
  __esModule: true,
  default: jest.fn(() => ({
    sendTelemetryEvent: jest.fn(),
    dispose: jest.fn(() => Promise.resolve()),
  })),
}));
