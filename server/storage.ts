import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { UserPermissions } from '../src/types/lead.js';
import { INITIAL_LEADS, INITIAL_LISTS } from '../src/data/presetLists.js';
import {
  CRM_STATE_VERSION,
  INITIAL_ARGUMENTS,
  normalizePersistedState,
  type CrmPersistedState,
} from '../src/utils/crmState.js';

export type StorageMode = 'kv' | 'ephemeral' | 'filesystem';

export interface StoredUser {
  id: string;
  name: string;
  username: string;
  role: string;
  permissions?: UserPermissions;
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
  readState(): Promise<CrmPersistedState>;
  writeState(state: CrmPersistedState): Promise<void>;
  readUsers(): Promise<StoredUser[]>;
  writeUsers(users: StoredUser[]): Promise<void>;
}

function createInitialSeedState(): CrmPersistedState {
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

function resolveKvCredentials(options: StorageOptions): { url: string; token: string } | null {
  const rawUrl = (
    options.kvUrl ??
    process.env.KV_REST_API_URL ??
    process.env.UPSTASH_REDIS_REST_URL ??
    ''
  ).trim();
  const rawToken = (
    options.kvToken ??
    process.env.KV_REST_API_TOKEN ??
    process.env.UPSTASH_REDIS_REST_TOKEN ??
    ''
  ).trim();

  if (!rawUrl || !rawToken) {
    return null;
  }

  return {
    url: rawUrl.replace(/\/+$/, ''),
    token: rawToken,
  };
}

function createKvStorage(
  url: string,
  token: string,
  keyPrefix: string,
  fetchImpl: typeof fetch,
): LeadRadarStorage {
  const stateKey = `${keyPrefix}:crm_state`;
  const usersKey = `${keyPrefix}:users`;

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

    async readState(): Promise<CrmPersistedState> {
      const raw = await kvCommand(['GET', stateKey]);
      if (typeof raw !== 'string' || !raw.trim()) {
        return createInitialSeedState();
      }
      try {
        const parsed = JSON.parse(raw) as Partial<CrmPersistedState>;
        return normalizePersistedState(parsed, INITIAL_LISTS, INITIAL_LEADS);
      } catch {
        return createInitialSeedState();
      }
    },

    async writeState(state: CrmPersistedState): Promise<void> {
      await kvCommand(['SET', stateKey, JSON.stringify(state)]);
    },

    async readUsers(): Promise<StoredUser[]> {
      const raw = await kvCommand(['GET', usersKey]);
      if (typeof raw !== 'string' || !raw.trim()) {
        return [];
      }
      try {
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? (parsed as StoredUser[]) : [];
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
  const stateFile = path.join(dataDir, 'crm_state.json');
  const usersFile = path.join(dataDir, 'users.json');

  // In-memory mirror keeps warm serverless instances fast and resilient even if /tmp is constrained
  let memoryState: CrmPersistedState | null = null;
  let memoryUsers: StoredUser[] | null = null;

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

    async readState(): Promise<CrmPersistedState> {
      if (ensureDir() && fs.existsSync(stateFile)) {
        try {
          const raw = fs.readFileSync(stateFile, 'utf-8');
          const parsed = JSON.parse(raw) as Partial<CrmPersistedState>;
          const normalized = normalizePersistedState(parsed, INITIAL_LISTS, INITIAL_LEADS);
          memoryState = normalized;
          return normalized;
        } catch {
          // Fall through to memory/seed state
        }
      }

      if (memoryState) {
        return memoryState;
      }

      const initial = createInitialSeedState();
      memoryState = initial;
      if (mode === 'filesystem' && ensureDir()) {
        try {
          fs.writeFileSync(stateFile, JSON.stringify(initial, null, 2), 'utf-8');
        } catch {
          // Ignore disk write failure on read-only environments
        }
      }
      return initial;
    },

    async writeState(state: CrmPersistedState): Promise<void> {
      memoryState = state;
      if (ensureDir()) {
        try {
          fs.writeFileSync(stateFile, JSON.stringify(state, null, 2), 'utf-8');
        } catch {
          if (mode === 'filesystem') {
            throw new Error('Não foi possível salvar crm_state.json no diretório de dados.');
          }
        }
      }
    },

    async readUsers(): Promise<StoredUser[]> {
      if (ensureDir() && fs.existsSync(usersFile)) {
        try {
          const raw = fs.readFileSync(usersFile, 'utf-8');
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            memoryUsers = parsed as StoredUser[];
            return memoryUsers;
          }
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
