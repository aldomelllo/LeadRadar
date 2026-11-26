import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import type { UserPermissions } from '../src/types/lead.js';
import { INITIAL_LEADS, INITIAL_LISTS } from '../src/data/presetLists.js';
import {
  CRM_STATE_VERSION,
  DEFAULT_WORKSPACE_ID,
  INITIAL_ARGUMENTS,
  normalizePersistedState,
  type CrmPersistedState,
} from '../src/utils/crmState.js';

const { Pool } = pg;

export type StorageMode = 'postgres' | 'kv' | 'ephemeral' | 'filesystem';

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

export interface PgQueryable {
  query(text: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
}

export interface PgPoolLike extends PgQueryable {
  connect(): Promise<PgQueryable & { release(): void }>;
}

export interface StorageOptions {
  dataDir?: string;
  databaseUrl?: string;
  pgPool?: PgPoolLike;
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

function resolvePostgresUrl(options: StorageOptions): string | null {
  if (options.databaseUrl !== undefined) {
    const clean = options.databaseUrl.trim();
    return clean || null;
  }

  // 1. Standard Neon, Vercel Postgres, Supabase & Prisma Postgres env var names (pooled first)
  const directCandidates = [
    process.env.DATABASE_URL,
    process.env.POSTGRES_URL,
    process.env.POSTGRES_PRISMA_URL,
    process.env.NEON_DATABASE_URL,
    process.env.DATABASE_URL_UNPOOLED,
    process.env.POSTGRES_URL_NON_POOLING,
  ];
  for (const candidate of directCandidates) {
    const clean = (candidate || '').trim();
    if (clean && /^postgres(ql)?:\/\//i.test(clean)) {
      return clean;
    }
  }

  // 2. Support custom Vercel Marketplace prefixes (e.g. LEADRADAR_DATABASE_URL / *_POSTGRES_URL)
  const envKeys = Object.keys(process.env);
  const prefixedKeys = envKeys
    .filter(
      (k) =>
        (k.endsWith('_DATABASE_URL') || k.endsWith('_POSTGRES_URL')) &&
        !k.endsWith('_NO_SSL'),
    )
    // Prefer pooled URLs over UNPOOLED/NON_POOLING
    .sort((a, b) => {
      const aUnpooled = a.includes('UNPOOLED') || a.includes('NON_POOLING') ? 1 : 0;
      const bUnpooled = b.includes('UNPOOLED') || b.includes('NON_POOLING') ? 1 : 0;
      return aUnpooled - bUnpooled;
    });

  for (const key of prefixedKeys) {
    const clean = (process.env[key] || '').trim();
    if (clean && /^postgres(ql)?:\/\//i.test(clean)) {
      return clean;
    }
  }

  return null;
}

function isLocalPostgresUrl(connectionString: string): boolean {
  try {
    const parsed = new URL(connectionString);
    return (
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === '::1'
    );
  } catch {
    return false;
  }
}

function createPostgresStorage(connectionString: string, injectedPool?: PgPoolLike): LeadRadarStorage {
  const isLocal = isLocalPostgresUrl(connectionString);
  const disableSsl = /[?&]sslmode=disable\b/i.test(connectionString);

  const pool: PgPoolLike =
    injectedPool ??
    new Pool({
      connectionString,
      max: 3,
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 10_000,
      ...(isLocal || disableSsl ? {} : { ssl: { rejectUnauthorized: false } }),
    });

  let schemaPromise: Promise<void> | null = null;

  async function ensureSchema(): Promise<void> {
    if (!schemaPromise) {
      schemaPromise = (async () => {
        await pool.query(`
          CREATE TABLE IF NOT EXISTS leadradar_workspaces (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            is_platform_default BOOLEAN NOT NULL DEFAULT FALSE,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          );
        `);
        await pool.query(`
          CREATE TABLE IF NOT EXISTS leadradar_users (
            id TEXT PRIMARY KEY,
            workspace_id TEXT NOT NULL,
            name TEXT NOT NULL,
            username TEXT NOT NULL UNIQUE,
            role TEXT NOT NULL,
            permissions JSONB NOT NULL DEFAULT '{}'::jsonb,
            is_platform_owner BOOLEAN NOT NULL DEFAULT FALSE,
            salt TEXT NOT NULL,
            password_hash TEXT NOT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          );
        `);
        await pool.query(`
          CREATE TABLE IF NOT EXISTS leadradar_crm_states (
            workspace_id TEXT PRIMARY KEY,
            lists JSONB NOT NULL DEFAULT '[]'::jsonb,
            leads JSONB NOT NULL DEFAULT '[]'::jsonb,
            arguments_db JSONB NOT NULL DEFAULT '[]'::jsonb,
            updated_at BIGINT NOT NULL DEFAULT 0,
            version INTEGER NOT NULL DEFAULT 2
          );
        `);
      })().catch((err) => {
        schemaPromise = null;
        throw err;
      });
    }
    await schemaPromise;
  }

  return {
    mode: 'postgres',
    isPersistent: true,

    async ping(): Promise<{ ok: boolean; error?: string }> {
      try {
        await ensureSchema();
        await pool.query('SELECT 1 AS ok');
        return { ok: true };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Falha ao conectar no PostgreSQL.',
        };
      }
    },

    async readWorkspaces(): Promise<WorkspaceRecord[]> {
      await ensureSchema();
      const { rows } = await pool.query(
        'SELECT id, name, is_platform_default, created_at FROM leadradar_workspaces ORDER BY is_platform_default DESC, created_at ASC',
      );
      return normalizeWorkspaces(
        rows.map((r) => ({
          id: r.id,
          name: r.name,
          isPlatformDefault: Boolean(r.is_platform_default),
          createdAt:
            r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at || ''),
        })),
      );
    },

    async writeWorkspaces(workspaces: WorkspaceRecord[]): Promise<void> {
      await ensureSchema();
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const ids = workspaces.map((w) => sanitizeWorkspaceId(w.id));
        for (const ws of workspaces) {
          const safeId = sanitizeWorkspaceId(ws.id);
          await client.query(
            `INSERT INTO leadradar_workspaces (id, name, is_platform_default, created_at)
             VALUES ($1, $2, $3, $4)
             ON CONFLICT (id) DO UPDATE SET
               name = EXCLUDED.name,
               is_platform_default = EXCLUDED.is_platform_default`,
            [
              safeId,
              ws.name,
              Boolean(ws.isPlatformDefault || safeId === DEFAULT_WORKSPACE_ID),
              ws.createdAt || new Date().toISOString(),
            ],
          );
        }
        if (ids.length === 0) {
          await client.query('DELETE FROM leadradar_workspaces');
        } else {
          await client.query('DELETE FROM leadradar_workspaces WHERE NOT (id = ANY($1::text[]))', [
            ids,
          ]);
        }
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    },

    async readUsers(): Promise<StoredUser[]> {
      await ensureSchema();
      const { rows } = await pool.query(
        `SELECT id, workspace_id, name, username, role, permissions, is_platform_owner, salt, password_hash, created_at
         FROM leadradar_users
         ORDER BY is_platform_owner DESC, created_at ASC`,
      );
      return normalizeStoredUsers(
        rows.map((r) => ({
          id: r.id,
          workspaceId: r.workspace_id,
          name: r.name,
          username: r.username,
          role: r.role,
          permissions: r.permissions as UserPermissions | undefined,
          isPlatformOwner: Boolean(r.is_platform_owner),
          salt: r.salt,
          passwordHash: r.password_hash,
          createdAt:
            r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at || ''),
        })),
      );
    },

    async writeUsers(users: StoredUser[]): Promise<void> {
      await ensureSchema();
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const ids = users.map((u) => u.id);
        for (const u of users) {
          await client.query(
            `INSERT INTO leadradar_users
               (id, workspace_id, name, username, role, permissions, is_platform_owner, salt, password_hash, created_at)
             VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10)
             ON CONFLICT (id) DO UPDATE SET
               workspace_id = EXCLUDED.workspace_id,
               name = EXCLUDED.name,
               username = EXCLUDED.username,
               role = EXCLUDED.role,
               permissions = EXCLUDED.permissions,
               is_platform_owner = EXCLUDED.is_platform_owner,
               salt = EXCLUDED.salt,
               password_hash = EXCLUDED.password_hash`,
            [
              u.id,
              sanitizeWorkspaceId(u.workspaceId),
              u.name,
              u.username,
              u.role,
              JSON.stringify(u.permissions || {}),
              Boolean(u.isPlatformOwner),
              u.salt,
              u.passwordHash,
              u.createdAt || new Date().toISOString(),
            ],
          );
        }
        if (ids.length === 0) {
          await client.query('DELETE FROM leadradar_users');
        } else {
          await client.query('DELETE FROM leadradar_users WHERE NOT (id = ANY($1::text[]))', [ids]);
        }
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    },

    async readState(workspaceId?: string): Promise<CrmPersistedState> {
      await ensureSchema();
      const safeId = sanitizeWorkspaceId(workspaceId);
      const isDefault = safeId === DEFAULT_WORKSPACE_ID;
      const { rows } = await pool.query(
        'SELECT lists, leads, arguments_db, updated_at, version FROM leadradar_crm_states WHERE workspace_id = $1',
        [safeId],
      );

      if (rows.length === 0) {
        return createSeedState(isDefault);
      }

      const row = rows[0];
      return normalizePersistedState(
        {
          lists: Array.isArray(row.lists) ? (row.lists as CrmPersistedState['lists']) : undefined,
          leads: Array.isArray(row.leads) ? (row.leads as CrmPersistedState['leads']) : undefined,
          argumentsDb: Array.isArray(row.arguments_db)
            ? (row.arguments_db as CrmPersistedState['argumentsDb'])
            : undefined,
          updatedAt: Number(row.updated_at) || 0,
          version: Number(row.version) || CRM_STATE_VERSION,
        },
        isDefault ? INITIAL_LISTS : [],
        isDefault ? INITIAL_LEADS : [],
      );
    },

    async writeState(state: CrmPersistedState, workspaceId?: string): Promise<void> {
      await ensureSchema();
      const safeId = sanitizeWorkspaceId(workspaceId);
      await pool.query(
        `INSERT INTO leadradar_crm_states (workspace_id, lists, leads, arguments_db, updated_at, version)
         VALUES ($1, $2::jsonb, $3::jsonb, $4::jsonb, $5, $6)
         ON CONFLICT (workspace_id) DO UPDATE SET
           lists = EXCLUDED.lists,
           leads = EXCLUDED.leads,
           arguments_db = EXCLUDED.arguments_db,
           updated_at = EXCLUDED.updated_at,
           version = EXCLUDED.version`,
        [
          safeId,
          JSON.stringify(state.lists),
          JSON.stringify(state.leads),
          JSON.stringify(state.argumentsDb),
          Math.trunc(Number(state.updatedAt) || Date.now()),
          state.version || CRM_STATE_VERSION,
        ],
      );
    },

    async deleteState(workspaceId: string): Promise<void> {
      await ensureSchema();
      const safeId = sanitizeWorkspaceId(workspaceId);
      await pool.query('DELETE FROM leadradar_crm_states WHERE workspace_id = $1', [safeId]);
    },
  };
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
  if (options.pgPool) {
    return createPostgresStorage(options.databaseUrl || 'postgresql://localhost/mock', options.pgPool);
  }

  const pgUrl = resolvePostgresUrl(options);
  if (pgUrl) {
    return createPostgresStorage(pgUrl);
  }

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
