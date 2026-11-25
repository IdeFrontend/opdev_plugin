/**
 * Copyright (c) 2025 Huawei Technologies Co., Ltd.
 * This program is free software, you can redistribute it and/or modify it under the terms and conditions of
 * CANN Open Software License Agreement Version 2.0 (the "License").
 * Please refer to the License for details. You may not use this file except in compliance with the License.
 * THIS SOFTWARE IS PROVIDED ON AN "AS IS" BASIS, WITHOUT WARRANTIES OF ANY KIND, EITHER EXPRESS OR IMPLIED,
 * INCLUDING BUT NOT LIMITED TO NON-INFRINGEMENT, MERCHANTABILITY, OR FITNESS FOR A PARTICULAR PURPOSE.
 * See LICENSE in the root of the software repository for the full text of the License.
 */

/**
 * Values esbuild substitutes into the bundle at build time (`define` option in
 * `scripts/build-extension.ts`). They are NOT declared at runtime, so every
 * read must be guarded with `typeof` — otherwise Jest, which loads the source
 * directly, throws a ReferenceError.
 *
 * Never put a real credential in this file: it is committed to git.
 */
declare const __TELEMETRY_KEY__: string;
