/**
 * Copyright (c) 2025 Huawei Technologies Co., Ltd.
 * This program is free software, you can redistribute it and/or modify it under the terms and conditions of
 * CANN Open Software License Agreement Version 2.0 (the "License").
 * Please refer to the License for details. You may not use this file except in compliance with the License.
 * THIS SOFTWARE IS PROVIDED ON AN "AS IS" BASIS, WITHOUT WARRANTIES OF ANY KIND, EITHER EXPRESS OR IMPLIED,
 * INCLUDING BUT NOT LIMITED TO NON-INFRINGEMENT, MERCHANTABILITY, OR FITNESS FOR A PARTICULAR PURPOSE.
 * See LICENSE in the root of the software repository for the full text of the License.
 */
import * as vscode from 'vscode';

/** Directory levels below the picked root that the walk enters. */
const MAX_DEPTH = 16;
/** Files the walk may visit before it stops looking. */
const MAX_VISITED_FILES = 20000;
/** Mirrors the library's per-file cap so both hosts fill the same files. */
const MAX_FILE_BYTES = 256 * 1024;

export type WorkspaceFile = {
  /** Path inside the picked workspace, using `/` separators. */
  path: string;
  text: string;
};

export type WorkspacePick = {
  files: WorkspaceFile[];
};

/** `node_modules` and dot entries never carry source text (library parity). */
function isSkippedName(name: string): boolean {
  return name.startsWith('.') || name === 'node_modules';
}

/** Read the requested basenames from a picked source workspace directory. */
export async function readSourceWorkspace(
  root: vscode.Uri,
  requested: readonly string[],
): Promise<WorkspaceFile[]> {
  const wanted = new Set(requested.map((name) => name.toLowerCase()));
  const files: WorkspaceFile[] = [];
  const queue: { uri: vscode.Uri;
    path: string;
    depth: number }[] = [
    {
      uri: root,
      path: '',
      depth: 0,
    },
  ];
  let visited = 0;

  while (queue.length > 0 && visited < MAX_VISITED_FILES) {
    const dir = queue.shift()!;
    let entries: [string, vscode.FileType][];

    try {
      entries = await vscode.workspace.fs.readDirectory(dir.uri);
    }
    catch {
      continue;
    }

    for (const [
      name,
      type,
    ] of entries) {
      if (isSkippedName(name)) {
        continue;
      }

      const childPath = dir.path ? `${dir.path}/${name}` : name;

      if ((type & vscode.FileType.Directory) !== 0) {
        if (dir.depth < MAX_DEPTH) {
          queue.push({
            uri: vscode.Uri.joinPath(dir.uri, name),
            path: childPath,
            depth: dir.depth + 1,
          });
        }

        continue;
      }

      if ((type & vscode.FileType.File) === 0) {
        continue;
      }

      visited += 1;

      if (visited > MAX_VISITED_FILES || !wanted.has(name.toLowerCase())) {
        continue;
      }

      const uri = vscode.Uri.joinPath(dir.uri, name);

      try {
        const stat = await vscode.workspace.fs.stat(uri);

        if (stat.size > MAX_FILE_BYTES) {
          continue;
        }

        const bytes = await vscode.workspace.fs.readFile(uri);

        files.push({
          path: childPath,
          text: new TextDecoder('utf-8')
            .decode(bytes),
        });
      }
      catch {
        // Unreadable entry: keep walking the rest of the tree.
      }
    }
  }

  return files;
}

/** Let the operator pick a source workspace and read the requested basenames. */
export async function pickSourceWorkspace(requested: readonly string[]): Promise<WorkspacePick | null> {
  const picked = await vscode.window.showOpenDialog({
    canSelectFolders: true,
    canSelectFiles: false,
    canSelectMany: false,
    openLabel: 'Select source workspace',
    title: 'Select source workspace',
  });
  const root = picked?.[0];

  if (!root) {
    return null;
  }

  return { files: await readSourceWorkspace(root, requested) };
}
