import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { UserPermissions } from '../src/types/lead.js';
import { INITIAL_LEADS, INITIAL_LISTS } from '../src/data/presetLists.js';
import {
  CRM_STATE_VERSION,
  DEFAULT_WORKSPACE_ID,
  INITIAL_ARGUMENTS,
  normalizePersistedState,
  type CrmPersistedState,
} from '../src/utils/crmState.js';

export type StorageMode = 'kv' | 'ephemeral' | 'filesystem';

export interface WorkspaceRecord {
  id: string;
  name: string;
  createdAt: string;
  isPlatformDefault?: boolean;
}

export interface StoredUser {
  id: string;
  name: string;
  username: string;
  role: string;
  permissions?: UserPermissions;
  workspaceId: string;
  isPlatformOwner?: boolean;
  salt: string;
  passwordHash: string;
  createdAt: string;
}

export interface StorageOptions {
  dataDir?: string;
  kvUrl?: string;
  kvToken?: string;
  keyPrefix?: string;
  isVercel?: boolean;
  fetchImpl?: typeof fetch;
}

export interface LeadRadarStorage {
  readonly mode: StorageMode;
  readonly isPersistent: boolean;
  readonly keyPrefix?: string;
  ping(): Promise<{ ok: boolean; error?: string }>;
  readWorkspaces(): Promise<WorkspaceRecord[]>;
  writeWorkspaces(workspaces: WorkspaceRecord[]): Promise<void>;
  readState(workspaceId?: string): Promise<CrmPersistedState>;
  writeState(state: CrmPersistedState, workspaceId?: string): Promise<void>;
  deleteState(workspaceId: string): Promise<void>;
  readUsers(): Promise<StoredUser[]>;
  writeUsers(users: StoredUser[]): Promise<void>;
}

export function createSeedState(includeSampleData: boolean): CrmPersistedState {
  if (!includeSampleData) {
    return normalizePersistedState(
      {
        lists: [],
        leads: [],
        argumentsDb: INITIAL_ARGUMENTS,
        updatedAt: 0,
        version: CRM_STATE_VERSION,
      },
      [],
      [],
    );
  }
  return normalizePersistedState(
    {
      lists: INITIAL_LISTS,
      leads: INITIAL_LEADS,
      argumentsDb: INITIAL_ARGUMENTS,
      updatedAt: 0,
      version: CRM_STATE_VERSION,
    },
    INITIAL_LISTS,
    INITIAL_LEADS,
  );
}

function sanitizeWorkspaceId(workspaceId?: string): string {
  const clean = (workspaceId || DEFAULT_WORKSPACE_ID).trim();
  if (!clean) return DEFAULT_WORKSPACE_ID;
  return clean.replace(/[^a-zA-Z0-9_-]/g, '_');
}

function normalizeStoredUsers(raw: unknown): StoredUser[] {
  if (!Array.isArray(raw)) return [];
  let hasOwner = raw.some(
    (u) => u && typeof u === 'object' && Boolean((u as StoredUser).isPlatformOwner),
  );
  return raw
    .filter((u): u is Partial<StoredUser> => Boolean(u && typeof u === 'object'))
    .map((u) => {
      const workspaceId = sanitizeWorkspaceId(u.workspaceId);
      const isAdmin = (u.role || '').trim().toLowerCase() === 'administrador';
      let isPlatformOwner = Boolean(u.isPlatformOwner);
      if (!hasOwner && isAdmin && workspaceId === DEFAULT_WORKSPACE_ID) {
        isPlatformOwner = true;
        hasOwner = true;
      }
      return {
        id: String(u.id || ''),
        name: String(u.name || ''),
        username: String(u.username || ''),
        role: String(u.role || 'Vendedor'),
        permissions: u.permissions,
        workspaceId,
        isPlatformOwner,
        salt: String(u.salt || ''),
        passwordHash: String(u.passwordHash || ''),
        createdAt: String(u.createdAt || new Date().toISOString()),
      };
    });
}

function normalizeWorkspaces(raw: unknown): WorkspaceRecord[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((w): w is Partial<WorkspaceRecord> => Boolean(w && typeof w === 'object' && w.id))
    .map((w) => ({
      id: sanitizeWorkspaceId(w.id),
      name: String(w.name || 'Conta Principal'),
      createdAt: String(w.createdAt || new Date().toISOString()),
      isPlatformDefault: Boolean(w.isPlatformDefault || w.id === DEFAULT_WORKSPACE_ID),
    }));
}

function resolveKvCredentials(options: StorageOptions): { url: string; token: string } | null {
  if (options.kvUrl !== undefined || options.kvToken !== undefined) {
    const rawUrl = (options.kvUrl ?? '').trim();
    const rawToken = (options.kvToken ?? '').trim();
    if (!rawUrl || !rawToken) return null;
    return { url: rawUrl.replace(/\/+$/, ''), token: rawToken };
  }

  // 1. Standard Vercel KV & Upstash Redis env var names
  const directPairs: Array<[string | undefined, string | undefined]> = [
    [process.env.UPSTASH_REDIS_REST_URL, process.env.UPSTASH_REDIS_REST_TOKEN],
    [process.env.KV_REST_API_URL, process.env.KV_REST_API_TOKEN],
  ];

  for (const [u, t] of directPairs) {
    const rawUrl = (u || '').trim();
    const rawToken = (t || '').trim();
    if (rawUrl && rawToken) {
      return { url: rawUrl.replace(/\/+$/, ''), token: rawToken };
    }
  }

  // 2. Support custom prefixes configured in Vercel Marketplace (e.g. LEADRADAR_KV_REST_API_URL)
  const envKeys = Object.keys(process.env);
  for (const key of envKeys) {
    if (key.endsWith('_UPSTASH_REDIS_REST_URL')) {
      const tokenKey = `${key.slice(0, -'_URL'.length)}_TOKEN`;
      const rawUrl = (process.env[key] || '').trim();
      const rawToken = (process.env[tokenKey] || '').trim();
      if (rawUrl && rawToken) {
        return { url: rawUrl.replace(/\/+$/, ''), token: rawToken };
      }
    }
    if (key.endsWith('_KV_REST_API_URL')) {
      const tokenKey = `${key.slice(0, -'_URL'.length)}_TOKEN`;
      const rawUrl = (process.env[key] || '').trim();
      const rawToken = (process.env[tokenKey] || '').trim();
      if (rawUrl && rawToken) {
        return { url: rawUrl.replace(/\/+$/, ''), token: rawToken };
      }
    }
  }

  return null;
}

function createKvStorage(
  url: string,
  token: string,
  keyPrefix: string,
  fetchImpl: typeof fetch,
): LeadRadarStorage {
  const usersKey = `${keyPrefix}:users`;
  const workspacesKey = `${keyPrefix}:workspaces`;
  const getStateKey = (workspaceId?: string) => {
    const safeId = sanitizeWorkspaceId(workspaceId);
    return safeId === DEFAULT_WORKSPACE_ID
      ? `${keyPrefix}:crm_state`
      : `${keyPrefix}:crm_state:${safeId}`;
  };

  async function kvCommand(command: string[]): Promise<unknown> {
    const response = await fetchImpl(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(command),
    });

    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new Error(`Erro no armazenamento KV (${response.status}): ${text || response.statusText}`);
    }

    const payload = (await response.json()) as { result?: unknown; error?: string };
    if (payload.error) {
      throw new Error(`Erro no armazenamento KV: ${payload.error}`);
    }
    return payload.result;
  }

  return {
    mode: 'kv',
    isPersistent: true,
    keyPrefix,

    async ping(): Promise<{ ok: boolean; error?: string }> {
      try {
        const res = await kvCommand(['PING']);
        return { ok: String(res).toUpperCase() === 'PONG' };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Falha ao conectar no Upstash Redis.',
        };
      }
    },

    async readWorkspaces(): Promise<WorkspaceRecord[]> {
      const raw = await kvCommand(['GET', workspacesKey]);
      if (typeof raw !== 'string' || !raw.trim()) return [];
      try {
        return normalizeWorkspaces(JSON.parse(raw));
      } catch {
        return [];
      }
    },

    async writeWorkspaces(workspaces: WorkspaceRecord[]): Promise<void> {
      await kvCommand(['SET', workspacesKey, JSON.stringify(workspaces)]);
    },

    async readState(workspaceId?: string): Promise<CrmPersistedState> {
      const safeId = sanitizeWorkspaceId(workspaceId);
      const isDefault = safeId === DEFAULT_WORKSPACE_ID;
      const raw = await kvCommand(['GET', getStateKey(safeId)]);
      if (typeof raw !== 'string' || !raw.trim()) {
        return createSeedState(isDefault);
      }
      try {
        const parsed = JSON.parse(raw) as Partial<CrmPersistedState>;
        return normalizePersistedState(
          parsed,
          isDefault ? INITIAL_LISTS : [],
          isDefault ? INITIAL_LEADS : [],
        );
      } catch {
        return createSeedState(isDefault);
      }
    },

    async writeState(state: CrmPersistedState, workspaceId?: string): Promise<void> {
      await kvCommand(['SET', getStateKey(workspaceId), JSON.stringify(state)]);
    },

    async deleteState(workspaceId: string): Promise<void> {
      await kvCommand(['DEL', getStateKey(workspaceId)]);
    },

    async readUsers(): Promise<StoredUser[]> {
      const raw = await kvCommand(['GET', usersKey]);
      if (typeof raw !== 'string' || !raw.trim()) {
        return [];
      }
      try {
        return normalizeStoredUsers(JSON.parse(raw));
      } catch {
        return [];
      }
    },

    async writeUsers(users: StoredUser[]): Promise<void> {
      await kvCommand(['SET', usersKey, JSON.stringify(users)]);
    },
  };
}

function createFileStorage(dataDir: string, mode: 'filesystem' | 'ephemeral'): LeadRadarStorage {
  const usersFile = path.join(dataDir, 'users.json');
  const workspacesFile = path.join(dataDir, 'workspaces.json');
  const getStateFile = (workspaceId?: string) => {
    const safeId = sanitizeWorkspaceId(workspaceId);
    return safeId === DEFAULT_WORKSPACE_ID
      ? path.join(dataDir, 'crm_state.json')
      : path.join(dataDir, `crm_state_${safeId}.json`);
  };

  // In-memory mirrors keep warm serverless instances fast and resilient
  const memoryStates = new Map<string, CrmPersistedState>();
  let memoryUsers: StoredUser[] | null = null;
  let memoryWorkspaces: WorkspaceRecord[] | null = null;

  function ensureDir(): boolean {
    try {
      if (!fs.existsSync(dataDir)) {
        fs.mkdirSync(dataDir, { recursive: true });
      }
      return true;
    } catch {
      return false;
    }
  }

  return {
    mode,
    isPersistent: mode === 'filesystem',

    async ping(): Promise<{ ok: boolean; error?: string }> {
      return { ok: ensureDir() };
    },

    async readWorkspaces(): Promise<WorkspaceRecord[]> {
      if (ensureDir() && fs.existsSync(workspacesFile)) {
        try {
          const raw = fs.readFileSync(workspacesFile, 'utf-8');
          const normalized = normalizeWorkspaces(JSON.parse(raw));
          memoryWorkspaces = normalized;
          return normalized;
        } catch {
          // Fall through to memory
        }
      }
      return memoryWorkspaces ? [...memoryWorkspaces] : [];
    },

    async writeWorkspaces(workspaces: WorkspaceRecord[]): Promise<void> {
      memoryWorkspaces = [...workspaces];
      if (ensureDir()) {
        try {
          fs.writeFileSync(workspacesFile, JSON.stringify(workspaces, null, 2), 'utf-8');
        } catch {
          if (mode === 'filesystem') {
            throw new Error('Não foi possível salvar workspaces.json no diretório de dados.');
          }
        }
      }
    },

    async readState(workspaceId?: string): Promise<CrmPersistedState> {
      const safeId = sanitizeWorkspaceId(workspaceId);
      const isDefault = safeId === DEFAULT_WORKSPACE_ID;
      const stateFile = getStateFile(safeId);

      if (ensureDir() && fs.existsSync(stateFile)) {
        try {
          const raw = fs.readFileSync(stateFile, 'utf-8');
          const parsed = JSON.parse(raw) as Partial<CrmPersistedState>;
          const normalized = normalizePersistedState(
            parsed,
            isDefault ? INITIAL_LISTS : [],
            isDefault ? INITIAL_LEADS : [],
          );
          memoryStates.set(safeId, normalized);
          return normalized;
        } catch {
          // Fall through to memory/seed state
        }
      }

      const cached = memoryStates.get(safeId);
      if (cached) {
        return cached;
      }

      const initial = createSeedState(isDefault);
      memoryStates.set(safeId, initial);
      if (mode === 'filesystem' && isDefault && ensureDir()) {
        try {
          fs.writeFileSync(stateFile, JSON.stringify(initial, null, 2), 'utf-8');
        } catch {
          // Ignore disk write failure on read-only environments
        }
      }
      return initial;
    },

    async writeState(state: CrmPersistedState, workspaceId?: string): Promise<void> {
      const safeId = sanitizeWorkspaceId(workspaceId);
      const stateFile = getStateFile(safeId);
      memoryStates.set(safeId, state);
      if (ensureDir()) {
        try {
          fs.writeFileSync(stateFile, JSON.stringify(state, null, 2), 'utf-8');
        } catch {
          if (mode === 'filesystem') {
            throw new Error('Não foi possível salvar o estado do CRM no diretório de dados.');
          }
        }
      }
    },

    async deleteState(workspaceId: string): Promise<void> {
      const safeId = sanitizeWorkspaceId(workspaceId);
      memoryStates.delete(safeId);
      const stateFile = getStateFile(safeId);
      try {
        if (fs.existsSync(stateFile)) {
          fs.unlinkSync(stateFile);
        }
      } catch {
        // Ignore cleanup errors
      }
    },

    async readUsers(): Promise<StoredUser[]> {
      if (ensureDir() && fs.existsSync(usersFile)) {
        try {
          const raw = fs.readFileSync(usersFile, 'utf-8');
          const normalized = normalizeStoredUsers(JSON.parse(raw));
          memoryUsers = normalized;
          return normalized;
        } catch {
          // Fall through to memory
        }
      }
      return memoryUsers ? [...memoryUsers] : [];
    },

    async writeUsers(users: StoredUser[]): Promise<void> {
      memoryUsers = [...users];
      if (ensureDir()) {
        try {
          fs.writeFileSync(usersFile, JSON.stringify(users, null, 2), 'utf-8');
        } catch {
          if (mode === 'filesystem') {
            throw new Error('Não foi possível salvar users.json no diretório de dados.');
          }
        }
      }
    },
  };
}

export function createStorage(options: StorageOptions = {}): LeadRadarStorage {
  const kv = resolveKvCredentials(options);
  if (kv) {
    const prefix = (options.keyPrefix ?? process.env.STORAGE_KEY_PREFIX ?? 'leadradar').trim() || 'leadradar';
    return createKvStorage(kv.url, kv.token, prefix, options.fetchImpl ?? fetch);
  }

  const isVercel = options.isVercel ?? Boolean(process.env.VERCEL);
  if (isVercel) {
    const tmpDir = options.dataDir ?? process.env.DATA_DIR ?? path.join(os.tmpdir(), 'leadradar-data');
    return createFileStorage(tmpDir, 'ephemeral');
  }

  const localDir = options.dataDir ?? process.env.DATA_DIR ?? path.resolve(process.cwd(), '.data');
  return createFileStorage(localDir, 'filesystem');
}
