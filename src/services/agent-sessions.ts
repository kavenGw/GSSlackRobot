import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { v5 as uuidv5 } from 'uuid';

export type AgentProvider = 'claude' | 'codex';
export interface AgentSession {
  provider: AgentProvider;
  sessionId?: string;
  fresh?: boolean;
  model?: string;
  unstarted?: boolean;
  showMeta?: boolean;
}

export function claudeSessionId(threadTs: string): string {
  return uuidv5(threadTs, '6ba7b810-9dad-11d1-80b4-00c04fd430c8');
}

export class AgentSessions {
  private sessions = new Map<string, AgentSession>();
  private legacy = new Set<string>();
  private pending: Promise<void> = Promise.resolve();

  constructor(private path = 'data/agent-sessions.json', private legacyPath = 'data/known-sessions.json') {}

  async load(): Promise<void> {
    try {
      const entries = JSON.parse(await readFile(this.path, 'utf8'));
      if (!Array.isArray(entries) || !entries.every(entry =>
        Array.isArray(entry) && typeof entry[0] === 'string' &&
        (entry[1]?.provider === 'claude' || entry[1]?.provider === 'codex') &&
        (entry[1].sessionId === undefined || typeof entry[1].sessionId === 'string') &&
        (entry[1].fresh === undefined || typeof entry[1].fresh === 'boolean') &&
        (entry[1].model === undefined || typeof entry[1].model === 'string') &&
        (entry[1].unstarted === undefined || typeof entry[1].unstarted === 'boolean') &&
        (entry[1].showMeta === undefined || typeof entry[1].showMeta === 'boolean'))) {
        throw new Error('Invalid agent sessions file');
      }
      this.sessions = new Map(entries);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    }
    try {
      const ids = JSON.parse(await readFile(this.legacyPath, 'utf8'));
      if (!Array.isArray(ids) || !ids.every(id => typeof id === 'string')) {
        throw new Error('Invalid legacy sessions file');
      }
      this.legacy = new Set(ids);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    }
  }

  // 新 thread 不立即写入，由调用方放行后 adopt，避免被拦截的首条消息占用 thread
  select(channel: string, threadTs: string, input: string): { session: AgentSession; text: string; isNew: boolean } {
    const key = `${channel}:${threadTs}`;
    const text = input.trim();
    let session = this.sessions.get(key);
    // unstarted：新 thread 只选了模型，首条 AI 消息仍按新 thread 校验
    if (session && !session.unstarted) return { session, text, isNew: false };
    const model = session?.model;
    const legacyId = claudeSessionId(threadTs);
    if (this.legacy.has(legacyId)) {
      session = { provider: 'claude', sessionId: legacyId };
      this.sessions.set(key, session);
      return { session, text, isNew: false };
    }
    session = /^codex(?:\s|$)/i.test(text) ? { provider: 'codex' } : { provider: 'claude', model };
    return { session, text: session.provider === 'codex' ? text.replace(/^codex(?:\s+|$)/i, '') : text, isNew: true };
  }

  adopt(channel: string, threadTs: string, session: AgentSession): void {
    this.sessions.set(`${channel}:${threadTs}`, session);
  }

  reset(channel: string, threadTs: string): AgentSession {
    const key = `${channel}:${threadTs}`;
    const prev = this.sessions.get(key);
    const session: AgentSession = { provider: 'claude', sessionId: randomUUID(), model: prev?.model };
    this.sessions.set(key, session);
    return session;
  }

  // 清空上下文但保留 provider；Claude 需新随机 id 避免与派生 id 冲突，fresh 标记下次不 resume
  clear(channel: string, threadTs: string, session: AgentSession): void {
    this.sessions.set(`${channel}:${threadTs}`, session.provider === 'claude'
      ? { provider: 'claude', sessionId: randomUUID(), fresh: true, model: session.model }
      : { provider: 'codex' });
  }

  // model 为 undefined 表示恢复本机默认；新 thread 以 unstarted 占位保存所选模型
  setModel(channel: string, threadTs: string, session: AgentSession, isNew: boolean, model: string | undefined): void {
    if (model) session.model = model;
    else delete session.model;
    session.showMeta = true;
    if (isNew) session.unstarted = true;
    this.sessions.set(`${channel}:${threadTs}`, session);
  }

  save(): Promise<void> {
    const snapshot = JSON.stringify([...this.sessions]);
    const operation = this.pending.then(async () => {
      await mkdir(dirname(this.path), { recursive: true });
      await writeFile(`${this.path}.tmp`, snapshot);
      await rename(`${this.path}.tmp`, this.path);
    });
    this.pending = operation.catch(() => {});
    return operation;
  }
}
