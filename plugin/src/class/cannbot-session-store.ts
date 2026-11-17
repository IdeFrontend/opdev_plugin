/**
 * Copyright (c) 2025 Huawei Technologies Co., Ltd.
 * This program is free software, you can redistribute it and/or modify it under the terms and conditions of
 * CANN Open Software License Agreement Version 2.0 (the "License").
 * Please refer to the License for details. You may not use this file except in compliance with the License.
 * THIS SOFTWARE IS PROVIDED ON AN "AS IS" BASIS, WITHOUT WARRANTIES OF ANY KIND, EITHER EXPRESS OR IMPLIED,
 * INCLUDING BUT NOT LIMITED TO NON-INFRINGEMENT, MERCHANTABILITY, OR FITNESS FOR A PARTICULAR PURPOSE.
 * See LICENSE in the root of the software repository for the full text of the License.
 */
import * as crypto from 'crypto';
import * as fs from 'fs';

import { PermanentStorage } from './permanent-storage';

/**
 * cannbot 会话 scope。宿主不 import 组件库构建产物，本地维护等价类型：
 * 字面量必须与 profiling-report `src/domain/cannbot.ts` 的 `CannbotScope`
 * 保持一致（同一份需求 API 契约）。
 */
export type CannbotScope = 'summary' | 'compute' | 'memory' | 'roofline';

/** cannwork 会话状态；字面量必须与组件库 `CannbotSessionStatus` 保持一致。 */
export type CannbotSessionStatus = 'running' | 'completed' | 'stopped' | 'error' | 'unknown';

/** 单条持久化记录：各 scope 最新 sessionId + 最近一次使用时间（超量裁剪的排序依据）。 */
interface CannbotSessionRecord {
  sessions: Partial<Record<CannbotScope, string>>;
  lastUsedAt: string;
}

/**
 * 报告内容哈希 → 会话记录。以内容 SHA-256 做 key：
 * 移动/改名报告仍能命中；内容一变哈希即变，旧记录自然失效。
 */
type CannbotSessionsMap = Record<string, CannbotSessionRecord>;

/**
 * 最多保留的记录条数。哈希无法反查文件路径，孤儿记录只能靠
 * lastUsedAt 时间窗裁剪：超出上限时删掉最久未使用的记录。
 */
const MAX_RECORDS = 200;

const STORAGE_KEY = 'profilingReport.cannbotSessions.v2';

export function isCannbotScope(value: string): value is CannbotScope {
  return value === 'summary' || value === 'compute' || value === 'memory' || value === 'roofline';
}

export function isCannbotSessionStatus(value: string): value is CannbotSessionStatus {
  return [
    'running',
    'completed',
    'stopped',
    'error',
    'unknown',
  ].includes(value);
}

interface HashCacheEntry {
  mtimeMs: number;
  size: number;
  hash: string;
}

/** 进程内哈希缓存：mtime 与 size 未变时直接复用，避免同一会话反复读文件。 */
const hashCache = new Map<string, HashCacheEntry>();

/**
 * 计算报告文件内容的 SHA-256（流式分块读取，不将整个文件读入内存）。
 * 文件不可读时返回 `undefined`：恢复视为无记录，保存静默跳过。
 */
export async function computeReportHash(filePath: string): Promise<string | undefined> {
  try {
    const stat = await fs.promises.stat(filePath);
    const cached = hashCache.get(filePath);

    if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
      return cached.hash;
    }

    const hash = await new Promise<string>((resolve, reject) => {
      const digest = crypto.createHash('sha256');
      const stream = fs.createReadStream(filePath);

      stream.on('data', (chunk) => digest.update(chunk));
      stream.on('error', reject);
      stream.on('end', () => resolve(digest.digest('hex')));
    });

    hashCache.set(filePath, {
      mtimeMs: stat.mtimeMs,
      size: stat.size,
      hash,
    });

    return hash;
  }
  catch {
    return undefined;
  }
}

/**
 * 读取某报告的全部 scope→sessionId 映射（无记录或存储不可用时返回 `{}`）。
 * 命中即视为活跃：异步刷新该记录的 lastUsedAt。
 */
export function loadReportSessions(reportHash: string): Partial<Record<CannbotScope, string>> {
  const storage = PermanentStorage.getInstance() as PermanentStorage | undefined;

  if (!storage) {
    return {};
  }

  const map = storage.get<CannbotSessionsMap>(STORAGE_KEY) ?? {};
  const record = map[reportHash];

  if (!record || !record.sessions) {
    return {};
  }

  map[reportHash] = {
    sessions: record.sessions,
    lastUsedAt: new Date()
      .toISOString(),
  };
  void storage.set(STORAGE_KEY, map);

  return record.sessions;
}

/** 覆盖写入某 scope 最新 sessionId（旧值即弃），超过上限时裁掉最久未使用的记录。存储不可用时静默跳过。 */
export function saveSessionId(reportHash: string, scope: CannbotScope, sessionId: string): void {
  const storage = PermanentStorage.getInstance() as PermanentStorage | undefined;

  if (!storage) {
    return;
  }

  const map = storage.get<CannbotSessionsMap>(STORAGE_KEY) ?? {};
  const previous = map[reportHash]?.sessions ?? {};
  const next: CannbotSessionsMap = {
    ...map,
    [reportHash]: {
      sessions: {
        ...previous,
        [scope]: sessionId,
      },
      lastUsedAt: new Date()
        .toISOString(),
    },
  };

  void storage.set(STORAGE_KEY, pruneRecords(next));
}

/** 超过上限时按 lastUsedAt 从新到旧保留前 MAX_RECORDS 条（ISO 时间字符串字典序即时间序）。 */
function pruneRecords(map: CannbotSessionsMap): CannbotSessionsMap {
  const entries = Object.entries(map);

  if (entries.length <= MAX_RECORDS) {
    return map;
  }

  return Object.fromEntries(entries
    .sort((a, b) => (a[1].lastUsedAt < b[1].lastUsedAt ? 1 : -1))
    .slice(0, MAX_RECORDS));
}
