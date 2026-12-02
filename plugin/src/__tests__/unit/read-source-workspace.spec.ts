/**
 * Copyright (c) 2025 Huawei Technologies Co., Ltd.
 * This program is free software, you can redistribute it and/or modify it under the terms and conditions of
 * CANN Open Software License Agreement Version 2.0 (the "License").
 * Please refer to the License for details. You may not use this file except in compliance with the License.
 * THIS SOFTWARE IS PROVIDED ON AN "AS IS" BASIS, WITHOUT WARRANTIES OF ANY KIND, EITHER EXPRESS OR IMPLIED,
 * INCLUDING BUT NOT LIMITED TO NON-INFRINGEMENT, MERCHANTABILITY, OR FITNESS FOR A PARTICULAR PURPOSE.
 * See LICENSE in the root of the software repository for the full text of the License.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';

import { readSourceWorkspace } from '@plugin/helpers/read-source-workspace';

describe('readSourceWorkspace', () => {
  let root: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'mstt-source-workspace-'));
    fs.mkdirSync(path.join(root, 'src', '.hidden'), { recursive: true });
    fs.mkdirSync(path.join(root, 'node_modules', 'pkg'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src', 'kernel.asc'), 'kernel void gather() {}');
    fs.writeFileSync(path.join(root, 'src', 'Kernel2.ASC'), 'case folded');
    fs.writeFileSync(path.join(root, 'src', '.hidden', 'kernel.asc'), 'hidden');
    fs.writeFileSync(path.join(root, 'node_modules', 'pkg', 'kernel.asc'), 'vendor');
    fs.writeFileSync(path.join(root, 'src', 'big.asc'), Buffer.alloc(256 * 1024 + 1, 'x'));
  });

  afterEach(() => {
    fs.rmSync(root, {
      recursive: true,
      force: true,
    });
  });

  it('reads only the requested basenames and skips hidden, vendor and oversized files', async () => {
    const files = await readSourceWorkspace(vscode.Uri.file(root), [
      'kernel.asc',
      'KERNEL2.ASC',
      'big.asc',
      'absent.asc',
    ]);

    expect(files.sort((a, b) => a.path.localeCompare(b.path)))
      .toEqual([
        {
          path: 'src/kernel.asc',
          text: 'kernel void gather() {}',
        },
        {
          path: 'src/Kernel2.ASC',
          text: 'case folded',
        },
      ]);
  });
});
