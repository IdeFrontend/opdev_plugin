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

type ContextValue = boolean | string;

export function createContextPublisher(
  isDisposed: ()=> boolean = () => false,
  initialValues: Readonly<Record<string, ContextValue>> = {},
) {
  // Initialize once per activation. A failed write invalidates the entry
  // without applying the initial default again.
  const published = new Map<string, ContextValue>(Object.entries(initialValues));
  const pending = new Map<string, { value: ContextValue;
    completion: Promise<void> }>();

  const publish = (key: string, value: ContextValue): Promise<void> => {
    const active = pending.get(key);

    if (active) {
      active.value = value;

      return active.completion;
    }

    // Unknown initial state needs an explicit write: the workbench may have
    // survived an extension-host restart with the previous value still set.
    if (isDisposed() || published.get(key) === value) {
      return Promise.resolve();
    }

    const request = {
      value,
      completion: Promise.resolve()
        .then(async () => {
          try {
            // One write per key at a time. Requests arriving during a write
            // replace the pending value. Other keys can proceed independently.
            while (!isDisposed() && published.get(key) !== request.value) {
              const next = request.value;

              try {
                await vscode.commands.executeCommand('setContext', key, next);
                published.set(key, next);
              }
              catch (error) {
                published.delete(key);

                if (request.value === next) {
                  throw error;
                }
              }
            }
          }
          finally {
            pending.delete(key);
          }
        }),
    };

    pending.set(key, request);

    return request.completion;
  };

  return {
    publish,
    getPublishedValue: (key: string) => published.get(key),
  };
}
