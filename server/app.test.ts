import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createApiApp } from './app.js';
import { createStorage, type PgPoolLike } from './storage.js';

async function withServer(
  app: ReturnType<typeof createApiApp>,
  fn: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  }
}

test('API full lifecycle: health, auth, permissions, CRM state, and fallback suggestion', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'leadradar-test-fs-'));
  const prevGemini = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;

  try {
    const storage = createStorage({ dataDir: tmpDir, isVercel: false, kvUrl: '', kvToken: '' });
    const app = createApiApp({ storage, sessionSecret: 'test-secret-key-1234567890' });

    await withServer(app, async (baseUrl) => {
      // 1. Health check & no-store header
      const healthRes = await fetch(`${baseUrl}/api/health`);
      assert.equal(healthRes.status, 200);
      assert.equal(healthRes.headers.get('cache-control'), 'no-store');
      const health = (await healthRes.json()) as { ok: boolean; storageMode: string; isPersistent: boolean };
      assert.equal(health.ok, true);
      assert.equal(health.storageMode, 'filesystem');
      assert.equal(health.isPersistent, true);

      // 2. Initial auth status has no profiles
      const statusBefore = await (await fetch(`${baseUrl}/api/auth/status`)).json();
      assert.equal(statusBefore.hasProfiles, false);
      assert.equal(statusBefore.profileCount, 0);

      // 3. First-run admin registration returns token
      const regRes = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Aldo Melo',
          username: 'aldo.admin',
          password: 'Password@123',
        }),
      });
      assert.equal(regRes.status, 201);
      const regData = (await regRes.json()) as { token?: string; user: { id: string; role: string } };
      assert.ok(regData.token);
      assert.equal(regData.user.role, 'Administrador');

      const adminHeaders = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${regData.token}`,
      };

      // 4. Config endpoint never exposes GEMINI_API_KEY value
      const cfgRes = await fetch(`${baseUrl}/api/config`, { headers: adminHeaders });
      assert.equal(cfgRes.status, 200);
      const cfg = (await cfgRes.json()) as Record<string, unknown>;
      assert.equal(cfg.hasGeminiKey, false);
      assert.equal('geminiApiKey' in cfg, false);

      // 5. Create seller profile and verify restricted permissions
      const sellerReg = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          name: 'Maria Vendas',
          username: 'maria.vendas',
          password: 'Password@123',
          role: 'Vendedor',
        }),
      });
      assert.equal(sellerReg.status, 201);

      const sellerLogin = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'maria.vendas', password: 'Password@123' }),
      });
      assert.equal(sellerLogin.status, 200);
      const sellerSession = (await sellerLogin.json()) as { token: string };

      const forbiddenDelete = await fetch(`${baseUrl}/api/lists/lista-odonto-sp`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${sellerSession.token}` },
      });
      assert.equal(forbiddenDelete.status, 403);

      // 6. CRM state GET & PUT roundtrip
      const stateRes = await fetch(`${baseUrl}/api/state`, { headers: adminHeaders });
      assert.equal(stateRes.status, 200);
      const state = (await stateRes.json()) as { lists: unknown[]; leads: Array<Record<string, unknown>> };
      assert.ok(state.lists.length > 0);
      assert.ok(state.leads.length > 0);

      const putRes = await fetch(`${baseUrl}/api/state`, {
        method: 'PUT',
        headers: adminHeaders,
        body: JSON.stringify({ ...state, updatedAt: Date.now() }),
      });
      assert.equal(putRes.status, 200);

      // 7. Fallback WhatsApp suggestion works without GEMINI_API_KEY
      const suggestRes = await fetch(`${baseUrl}/api/leads/suggest-message`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ lead: state.leads[0], tone: 'consultivo' }),
      });
      assert.equal(suggestRes.status, 200);
      const suggestData = (await suggestRes.json()) as { message: string; aiGenerated: boolean };
      assert.ok(suggestData.message.length > 20);
      assert.equal(suggestData.aiGenerated, false);

      // 8. Unknown API route and malformed JSON return JSON errors
      const notFoundRes = await fetch(`${baseUrl}/api/nao-existe`);
      assert.equal(notFoundRes.status, 404);
      const notFoundJson = (await notFoundRes.json()) as { error: string };
      assert.ok(notFoundJson.error);

      const badJsonRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{invalid-json',
      });
      assert.equal(badJsonRes.status, 400);
      const badJson = (await badJsonRes.json()) as { error: string };
      assert.ok(badJson.error);
    });
  } finally {
    if (prevGemini !== undefined) process.env.GEMINI_API_KEY = prevGemini;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Vercel ephemeral mode keeps signed sessions valid across cold starts', async () => {
  const tmpDir1 = fs.mkdtempSync(path.join(os.tmpdir(), 'leadradar-vercel-1-'));
  const tmpDir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'leadradar-vercel-2-'));
  const sharedSecret = 'vercel-shared-session-secret-999999';

  try {
    const storage1 = createStorage({ dataDir: tmpDir1, isVercel: true, kvUrl: '', kvToken: '' });
    assert.equal(storage1.mode, 'ephemeral');
    assert.equal(storage1.isPersistent, false);

    const app1 = createApiApp({ storage: storage1, sessionSecret: sharedSecret });
    let token = '';

    await withServer(app1, async (baseUrl) => {
      const regRes = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Admin Vercel',
          username: 'admin.vercel',
          password: 'Password@123',
        }),
      });
      assert.equal(regRes.status, 201);
      const body = (await regRes.json()) as { token: string };
      token = body.token;
    });

    // Simulate a brand-new cold-start lambda instance with an empty /tmp directory
    const storage2 = createStorage({ dataDir: tmpDir2, isVercel: true, kvUrl: '', kvToken: '' });
    const app2 = createApiApp({ storage: storage2, sessionSecret: sharedSecret });

    await withServer(app2, async (baseUrl) => {
      const stateRes = await fetch(`${baseUrl}/api/state`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(stateRes.status, 200);
      const state = (await stateRes.json()) as { lists: unknown[]; leads: unknown[] };
      assert.ok(state.lists.length > 0);
    });
  } finally {
    fs.rmSync(tmpDir1, { recursive: true, force: true });
    fs.rmSync(tmpDir2, { recursive: true, force: true });
  }
});

test('Upstash Redis / Vercel KV REST storage adapter persists users and CRM state', async () => {
  const store = new Map<string, string>();

  const mockFetch: typeof fetch = async (input, init) => {
    assert.equal(String(input), 'https://fake-upstash.example.com');
    const authHeader = (init?.headers as Record<string, string>)?.Authorization;
    assert.equal(authHeader, 'Bearer fake-kv-token');

    const command = JSON.parse(String(init?.body)) as string[];
    if (command[0] === 'PING') {
      return new Response(JSON.stringify({ result: 'PONG' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (command[0] === 'GET') {
      return new Response(JSON.stringify({ result: store.get(command[1]) ?? null }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (command[0] === 'SET') {
      store.set(command[1], command[2]);
      return new Response(JSON.stringify({ result: 'OK' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (command[0] === 'DEL') {
      store.delete(command[1]);
      return new Response(JSON.stringify({ result: 1 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ error: 'Unsupported command' }), { status: 400 });
  };

  const storage = createStorage({
    kvUrl: 'https://fake-upstash.example.com/',
    kvToken: 'fake-kv-token',
    keyPrefix: 'leadradar_test',
    fetchImpl: mockFetch,
  });

  assert.equal(storage.mode, 'kv');
  assert.equal(storage.isPersistent, true);

  const app = createApiApp({ storage, sessionSecret: 'kv-test-secret' });
  await withServer(app, async (baseUrl) => {
    const pingRes = await fetch(`${baseUrl}/api/health?ping=1`);
    assert.equal(pingRes.status, 200);
    const pingJson = (await pingRes.json()) as {
      ok: boolean;
      storageMode: string;
      dbConnected: boolean;
      keyPrefix: string;
    };
    assert.equal(pingJson.ok, true);
    assert.equal(pingJson.storageMode, 'kv');
    assert.equal(pingJson.dbConnected, true);
    assert.equal(pingJson.keyPrefix, 'leadradar_test');

    const regRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'KV Admin',
        username: 'kv.admin',
        password: 'Password@123',
      }),
    });
    assert.equal(regRes.status, 201);
    assert.ok(store.has('leadradar_test:users'));

    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'kv.admin', password: 'Password@123' }),
    });
    assert.equal(loginRes.status, 200);
    const { token } = (await loginRes.json()) as { token: string };

    const stateRes = await fetch(`${baseUrl}/api/state`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const state = await stateRes.json();
    const putRes = await fetch(`${baseUrl}/api/state`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ ...state, updatedAt: 1_750_000_000_000 }),
    });
    assert.equal(putRes.status, 200);
    assert.ok(store.has('leadradar_test:crm_state'));
  });

  // Verify auto-detection of custom Vercel Marketplace Upstash prefixes
  process.env.LEADRADAR_KV_REST_API_URL = 'https://prefixed-upstash.example.com';
  process.env.LEADRADAR_KV_REST_API_TOKEN = 'prefixed-token';
  try {
    const prefixedStorage = createStorage({ fetchImpl: mockFetch });
    assert.equal(prefixedStorage.mode, 'kv');
    assert.equal(prefixedStorage.isPersistent, true);
  } finally {
    delete process.env.LEADRADAR_KV_REST_API_URL;
    delete process.env.LEADRADAR_KV_REST_API_TOKEN;
  }
});

test('ADMIN_USERNAME and ADMIN_PASSWORD env vars bootstrap an Admin account on cold start', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'leadradar-bootstrap-'));
  const prevUser = process.env.ADMIN_USERNAME;
  const prevPass = process.env.ADMIN_PASSWORD;
  const prevName = process.env.ADMIN_NAME;

  process.env.ADMIN_USERNAME = 'bootstrap.admin';
  process.env.ADMIN_PASSWORD = 'Password@123';
  process.env.ADMIN_NAME = 'Admin Bootstrap';

  try {
    const storage = createStorage({ dataDir: tmpDir, isVercel: true, kvUrl: '', kvToken: '' });
    const app = createApiApp({ storage, sessionSecret: 'bootstrap-secret-123' });

    await withServer(app, async (baseUrl) => {
      const status = (await (await fetch(`${baseUrl}/api/auth/status`)).json()) as {
        hasProfiles: boolean;
        profileCount: number;
      };
      assert.equal(status.hasProfiles, true);
      assert.equal(status.profileCount, 1);

      const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'bootstrap.admin', password: 'Password@123' }),
      });
      assert.equal(loginRes.status, 200);
      const loginData = (await loginRes.json()) as { token: string; user: { role: string; name: string } };
      assert.ok(loginData.token);
      assert.equal(loginData.user.role, 'Administrador');
      assert.equal(loginData.user.name, 'Admin Bootstrap');
    });
  } finally {
    if (prevUser === undefined) delete process.env.ADMIN_USERNAME;
    else process.env.ADMIN_USERNAME = prevUser;
    if (prevPass === undefined) delete process.env.ADMIN_PASSWORD;
    else process.env.ADMIN_PASSWORD = prevPass;
    if (prevName === undefined) delete process.env.ADMIN_NAME;
    else process.env.ADMIN_NAME = prevName;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('HttpOnly cookie restores session across reloads and ephemeral cold starts without asking to recreate Admin', async () => {
  const tmpDir1 = fs.mkdtempSync(path.join(os.tmpdir(), 'leadradar-cookie-1-'));
  const tmpDir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'leadradar-cookie-2-'));
  const sharedSecret = 'cookie-shared-secret-abcdef123456';

  try {
    const storage1 = createStorage({ dataDir: tmpDir1, isVercel: true, kvUrl: '', kvToken: '' });
    const app1 = createApiApp({ storage: storage1, sessionSecret: sharedSecret });
    let cookiePair = '';

    await withServer(app1, async (baseUrl) => {
      const regRes = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workspaceName: 'Agência Aldo',
          name: 'Aldo Melo',
          username: 'aldo.cookie',
          password: 'Password@123',
        }),
      });
      assert.equal(regRes.status, 201);
      const setCookie = regRes.headers.get('set-cookie') || '';
      assert.ok(setCookie.includes('leadradar_session='));
      assert.ok(setCookie.includes('HttpOnly'));
      cookiePair = setCookie.split(';')[0];
    });

    // Cold-start instance with empty /tmp still recognizes cookie session and never asks to recreate Admin
    const storage2 = createStorage({ dataDir: tmpDir2, isVercel: true, kvUrl: '', kvToken: '' });
    const app2 = createApiApp({ storage: storage2, sessionSecret: sharedSecret });

    await withServer(app2, async (baseUrl) => {
      const statusRes = await fetch(`${baseUrl}/api/auth/status`, {
        headers: { Cookie: cookiePair },
      });
      assert.equal(statusRes.status, 200);
      const status = (await statusRes.json()) as {
        hasProfiles: boolean;
        currentUser: { username: string; workspaceName?: string; isPlatformOwner?: boolean } | null;
        token?: string;
      };
      assert.equal(status.hasProfiles, true);
      assert.equal(status.currentUser?.username, 'aldo.cookie');
      assert.equal(status.currentUser?.workspaceName, 'Agência Aldo');
      assert.equal(status.currentUser?.isPlatformOwner, true);
      assert.ok(status.token);

      const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
        method: 'POST',
        headers: { Cookie: cookiePair },
      });
      assert.equal(logoutRes.status, 200);
      assert.ok((logoutRes.headers.get('set-cookie') || '').includes('Max-Age=0'));
    });
  } finally {
    fs.rmSync(tmpDir1, { recursive: true, force: true });
    fs.rmSync(tmpDir2, { recursive: true, force: true });
  }
});

test('Multi-tenant client workspaces completely isolate leads, lists, and team users', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'leadradar-tenant-'));
  try {
    const storage = createStorage({ dataDir: tmpDir, isVercel: false, kvUrl: '', kvToken: '' });
    const app = createApiApp({ storage, sessionSecret: 'tenant-secret-123456' });

    await withServer(app, async (baseUrl) => {
      // 1. Register Platform Owner in default workspace
      const ownerReg = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workspaceName: 'LeadRadar Matriz',
          name: 'Aldo Dono',
          username: 'aldo.dono',
          password: 'Password@123',
        }),
      });
      assert.equal(ownerReg.status, 201);
      const ownerData = (await ownerReg.json()) as {
        token: string;
        user: { id: string; isPlatformOwner?: boolean; workspaceId?: string };
      };
      assert.equal(ownerData.user.isPlatformOwner, true);

      const ownerHeaders = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ownerData.token}`,
      };

      // 2. Create an isolated client workspace (clean CRM, no sample leads)
      const createWsRes = await fetch(`${baseUrl}/api/workspaces`, {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({
          workspaceName: 'Cliente Beta Ltda',
          adminName: 'Beatriz Cliente',
          username: 'bia.beta',
          password: 'Password@123',
          includeSampleData: false,
        }),
      });
      assert.equal(createWsRes.status, 201);
      const wsCreated = (await createWsRes.json()) as {
        workspace: { id: string; name: string };
        adminUser: { id: string; workspaceId?: string; isPlatformOwner?: boolean };
      };
      assert.equal(wsCreated.workspace.name, 'Cliente Beta Ltda');
      assert.equal(wsCreated.adminUser.isPlatformOwner, false);
      assert.notEqual(wsCreated.adminUser.workspaceId, ownerData.user.workspaceId);

      // 3. Client Admin logs in and gets a completely empty, isolated CRM
      const clientLogin = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'bia.beta', password: 'Password@123' }),
      });
      assert.equal(clientLogin.status, 200);
      const clientSession = (await clientLogin.json()) as { token: string };
      const clientHeaders = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${clientSession.token}`,
      };

      const clientStateRes = await fetch(`${baseUrl}/api/state`, { headers: clientHeaders });
      const clientState = (await clientStateRes.json()) as { lists: unknown[]; leads: unknown[] };
      assert.equal(clientState.lists.length, 0);
      assert.equal(clientState.leads.length, 0);

      // Owner's workspace still has its own leads untouched
      const ownerStateRes = await fetch(`${baseUrl}/api/state`, { headers: ownerHeaders });
      const ownerState = (await ownerStateRes.json()) as { lists: unknown[]; leads: unknown[] };
      assert.ok(ownerState.leads.length > 0);

      // 4. Client Admin can only see users in their own workspace & cannot access /api/workspaces
      const clientProfilesRes = await fetch(`${baseUrl}/api/auth/profiles`, { headers: clientHeaders });
      const clientProfiles = (await clientProfilesRes.json()) as { profiles: Array<{ username: string }> };
      assert.deepEqual(
        clientProfiles.profiles.map((p) => p.username),
        ['bia.beta'],
      );

      const forbiddenWsList = await fetch(`${baseUrl}/api/workspaces`, { headers: clientHeaders });
      assert.equal(forbiddenWsList.status, 403);

      const crossTenantDelete = await fetch(
        `${baseUrl}/api/auth/profiles/${encodeURIComponent(ownerData.user.id)}`,
        { method: 'DELETE', headers: clientHeaders },
      );
      assert.equal(crossTenantDelete.status, 404);

      // 5. Platform Owner can list and delete the client workspace
      const wsListRes = await fetch(`${baseUrl}/api/workspaces`, { headers: ownerHeaders });
      assert.equal(wsListRes.status, 200);
      const wsList = (await wsListRes.json()) as { workspaces: Array<{ id: string }> };
      assert.equal(wsList.workspaces.length, 2);

      const delWsRes = await fetch(
        `${baseUrl}/api/workspaces/${encodeURIComponent(wsCreated.workspace.id)}`,
        { method: 'DELETE', headers: ownerHeaders },
      );
      assert.equal(delWsRes.status, 200);
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('PostgreSQL (Neon / Supabase) storage adapter auto-creates schema and persists multi-tenant data', async () => {
  const tablesCreated = new Set<string>();
  const workspacesTable = new Map<string, Record<string, unknown>>();
  const usersTable = new Map<string, Record<string, unknown>>();
  const statesTable = new Map<string, Record<string, unknown>>();

  const runQuery = async (
    text: string,
    params: unknown[] = [],
  ): Promise<{ rows: Record<string, unknown>[] }> => {
    const sql = text.trim();
    if (/^CREATE TABLE IF NOT EXISTS\s+(\w+)/i.test(sql)) {
      const m = sql.match(/^CREATE TABLE IF NOT EXISTS\s+(\w+)/i);
      if (m) tablesCreated.add(m[1]);
      return { rows: [] };
    }
    if (/^SELECT 1/i.test(sql)) {
      return { rows: [{ ok: 1 }] };
    }
    if (/^(BEGIN|COMMIT|ROLLBACK)$/i.test(sql)) {
      return { rows: [] };
    }
    if (/^SELECT .* FROM leadradar_workspaces/is.test(sql)) {
      return { rows: Array.from(workspacesTable.values()) };
    }
    if (/^INSERT INTO leadradar_workspaces/i.test(sql)) {
      const [id, name, isDefault, createdAt] = params;
      workspacesTable.set(String(id), {
        id,
        name,
        is_platform_default: Boolean(isDefault),
        created_at: createdAt,
      });
      return { rows: [] };
    }
    if (/^DELETE FROM leadradar_workspaces WHERE NOT/i.test(sql)) {
      const keep = new Set(params[0] as string[]);
      for (const k of Array.from(workspacesTable.keys())) {
        if (!keep.has(k)) workspacesTable.delete(k);
      }
      return { rows: [] };
    }
    if (/^SELECT .* FROM leadradar_users/is.test(sql)) {
      return { rows: Array.from(usersTable.values()) };
    }
    if (/^INSERT INTO leadradar_users/i.test(sql)) {
      const [id, wsId, name, username, role, permsJson, isOwner, salt, hash, createdAt] = params;
      usersTable.set(String(id), {
        id,
        workspace_id: wsId,
        name,
        username,
        role,
        permissions: JSON.parse(String(permsJson)),
        is_platform_owner: Boolean(isOwner),
        salt,
        password_hash: hash,
        created_at: createdAt,
      });
      return { rows: [] };
    }
    if (/^DELETE FROM leadradar_users WHERE NOT/i.test(sql)) {
      const keep = new Set(params[0] as string[]);
      for (const k of Array.from(usersTable.keys())) {
        if (!keep.has(k)) usersTable.delete(k);
      }
      return { rows: [] };
    }
    if (/^SELECT .* FROM leadradar_crm_states/i.test(sql)) {
      const row = statesTable.get(String(params[0]));
      return { rows: row ? [row] : [] };
    }
    if (/^INSERT INTO leadradar_crm_states/i.test(sql)) {
      const [wsId, listsJson, leadsJson, argsJson, updatedAt, version] = params;
      statesTable.set(String(wsId), {
        workspace_id: wsId,
        lists: JSON.parse(String(listsJson)),
        leads: JSON.parse(String(leadsJson)),
        arguments_db: JSON.parse(String(argsJson)),
        updated_at: String(updatedAt),
        version,
      });
      return { rows: [] };
    }
    if (/^DELETE FROM leadradar_crm_states/i.test(sql)) {
      statesTable.delete(String(params[0]));
      return { rows: [] };
    }
    throw new Error(`Unexpected SQL in test mock: ${sql}`);
  };

  const mockPool: PgPoolLike = {
    query: runQuery,
    connect: async () => ({
      query: runQuery,
      release: () => {},
    }),
  };

  const storage = createStorage({ pgPool: mockPool });
  assert.equal(storage.mode, 'postgres');
  assert.equal(storage.isPersistent, true);

  const app = createApiApp({ storage, sessionSecret: 'pg-test-secret-999' });
  await withServer(app, async (baseUrl) => {
    const health = (await (await fetch(`${baseUrl}/api/health?ping=1`)).json()) as {
      ok: boolean;
      storageMode: string;
      isPersistent: boolean;
      dbConnected: boolean;
    };
    assert.equal(health.ok, true);
    assert.equal(health.storageMode, 'postgres');
    assert.equal(health.isPersistent, true);
    assert.equal(health.dbConnected, true);
    assert.ok(tablesCreated.has('leadradar_workspaces'));
    assert.ok(tablesCreated.has('leadradar_users'));
    assert.ok(tablesCreated.has('leadradar_crm_states'));

    const regRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        workspaceName: 'Conta Neon Principal',
        name: 'Aldo Neon',
        username: 'aldo.neon',
        password: 'Password@123',
      }),
    });
    assert.equal(regRes.status, 201);
    const { token } = (await regRes.json()) as { token: string };
    assert.equal(usersTable.size, 1);
    assert.equal(workspacesTable.size, 1);

    const headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    };

    const wsRes = await fetch(`${baseUrl}/api/workspaces`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        workspaceName: 'Cliente Neon SaaS',
        adminName: 'Carlos Cliente',
        username: 'carlos.neon',
        password: 'Password@123',
        includeSampleData: false,
      }),
    });
    assert.equal(wsRes.status, 201);
    assert.equal(workspacesTable.size, 2);
    assert.equal(usersTable.size, 2);
    assert.equal(statesTable.size, 1);
  });
});

test('Gemini Free Tier fallback curates REAL web articles and maps exact verified article URLs by INDEX', async () => {
  const { buildBrazilianSearchQueries, parseGoogleNewsRss } = await import('./webSearch.js');

  // Verify RSS parser filters out social posts & crime news while preserving real B2B articles
  const sampleRss = `<rss><channel>
    <item>
      <title>Avaliações no Google: como transformar estrelas em clientes - Portal Sorocaba.com</title>
      <link>https://news.google.com/rss/articles/REAL_ARTICLE_1</link>
      <source url="https://portalsorocaba.com.br">Portal Sorocaba.com</source>
      <pubDate>Tue, 03 Nov 2026 08:00:00 GMT</pubDate>
    </item>
    <item>
      <title>Post aleatório - Instagram</title>
      <link>https://news.google.com/rss/articles/INSTA_POST</link>
      <source url="https://instagram.com">Instagram</source>
    </item>
    <item>
      <title>Suspeito é morto em operação policial - Portal X</title>
      <link>https://news.google.com/rss/articles/CRIME_ITEM</link>
      <source url="https://portalx.com.br">Portal X</source>
    </item>
  </channel></rss>`;

  const parsedRss = parseGoogleNewsRss(sampleRss);
  assert.equal(parsedRss.length, 1);
  assert.equal(parsedRss[0].title, 'Avaliações no Google: como transformar estrelas em clientes');
  assert.equal(parsedRss[0].source, 'Portal Sorocaba.com');
  assert.equal(parsedRss[0].url, 'https://news.google.com/rss/articles/REAL_ARTICLE_1');

  const queries = buildBrazilianSearchQueries(
    'Advocacia',
    'Importância de ter site próprio, impacto das avaliações no Google Meu Negócio',
  );
  assert.ok(queries.length >= 2);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'leadradar-gemini-429-'));
  const calls: Array<{ model: string; hasTools: boolean }> = [];

  const mockAi = {
    models: {
      async generateContent(params: {
        model: string;
        contents: string;
        config?: Record<string, unknown>;
      }) {
        const hasTools = Boolean(params.config?.tools);
        calls.push({ model: params.model, hasTools });

        if (hasTools) {
          throw new Error(
            '{"error":{"code":429,"message":"You exceeded your current quota","status":"RESOURCE_EXHAUSTED"}}',
          );
        }

        // Model returns INDEX references to real articles (and even if it tried to add LINK, server ignores it)
        return {
          text: `---ITEM---
INDEX: 1
HEAD: Estratégias de marketing jurídico ampliam fechamento de contratos
RESUMO: Conforme matéria publicada em Direito News, advogados relatam resultados expressivos ao estruturar marketing jurídico digital para captar clientes com intenção ativa.
---ITEM---
INDEX: 2
HEAD: Avaliações no Google transformam buscas locais em novos clientes
RESUMO: Segundo publicação do Portal Sorocaba.com, gerenciar e responder avaliações no Perfil da Empresa no Google gera confiança imediata e atrai clientes prontos para fechar.`,
        };
      },
    },
  };

  const mockSearchArticles = async () => ({
    provider: 'google_news_rss' as const,
    articles: [
      {
        title: 'Advogados relatam resultados expressivos após estratégia de marketing jurídico',
        source: 'Direito News',
        url: 'https://direitonews.com.br/materia-real-marketing-juridico-2026',
        publishedAt: 'Tue, 10 Nov 2026 10:00:00 GMT',
      },
      {
        title: 'Avaliações no Google: como pedir, responder e transformar as estrelas em clientes',
        source: 'Portal Sorocaba.com',
        url: 'https://portalsorocaba.com.br/materia-real-avaliacoes-google-2026',
        publishedAt: 'Tue, 03 Nov 2026 08:00:00 GMT',
      },
    ],
  });

  try {
    const storage = createStorage({
      dataDir: tmpDir,
      isVercel: false,
      databaseUrl: '',
      kvUrl: '',
      kvToken: '',
    });
    const app = createApiApp({
      storage,
      sessionSecret: 'gemini-fallback-secret-123',
      genAiClient: mockAi,
      searchArticles: mockSearchArticles,
    });

    await withServer(app, async (baseUrl) => {
      const regRes = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Admin Gemini',
          username: 'admin.gemini',
          password: 'Password@123',
        }),
      });
      const { token } = (await regRes.json()) as { token: string };
      const headers = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      };

      // 1. Arguments research falls back cleanly from grounded 429 -> real articles + Gemini INDEX curation
      const res = await fetch(`${baseUrl}/api/arguments/research`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          niche: 'Advocacia',
          topics: 'site próprio, avaliações Google Meu Negócio',
        }),
      });
      assert.equal(res.status, 200);
      const data = (await res.json()) as {
        candidates: Array<{ head: string; summary: string; sourceLink: string }>;
        usedGrounding: boolean;
        searchProvider: string;
      };
      assert.equal(data.usedGrounding, true);
      assert.equal(data.searchProvider, 'google_news_rss');
      assert.equal(data.candidates.length, 2);
      assert.equal(
        data.candidates[0].sourceLink,
        'https://direitonews.com.br/materia-real-marketing-juridico-2026',
      );
      assert.equal(
        data.candidates[1].sourceLink,
        'https://portalsorocaba.com.br/materia-real-avaliacoes-google-2026',
      );
      assert.equal(calls[0].hasTools, true);
      assert.equal(calls[1].hasTools, false);

      // 2. Social enrich returns friendly 429 message instead of raw JSON or hallucinated URLs
      const socialRes = await fetch(`${baseUrl}/api/leads/enrich-social`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ name: 'Clínica Exemplo', city: 'São Paulo, SP' }),
      });
      assert.equal(socialRes.status, 429);
      const socialData = (await socialRes.json()) as { quotaExceeded?: boolean; error?: string };
      assert.equal(socialData.quotaExceeded, true);
      assert.ok(socialData.error?.includes('Google Search Grounding'));
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Arguments research caches grounding 429 cooldown and falls back to real articles when Gemini fails/times out', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'leadradar-gemini-fallback-'));
  const calls: Array<{ model: string; hasTools: boolean }> = [];

  const mockAi = {
    models: {
      async generateContent(params: {
        model: string;
        contents: string;
        config?: Record<string, unknown>;
      }) {
        const hasTools = Boolean(params.config?.tools);
        calls.push({ model: params.model, hasTools });
        if (hasTools) {
          throw new Error(
            '{"error":{"code":429,"message":"You exceeded your current quota","status":"RESOURCE_EXHAUSTED"}}',
          );
        }
        throw new Error('Timeout após 12s em Gemini');
      },
    },
  };

  const mockSearchArticles = async () => ({
    provider: 'google_news_rss' as const,
    articles: [
      {
        title: 'Por que clínicas de estética perdem clientes sem site próprio',
        source: 'Sebrae Nacional',
        url: 'https://sebrae.com.br/materia-real-estetica-site-2026',
        snippet: 'Estudo mostra que clientes pesquisam no Google antes de agendar procedimentos.',
      },
      {
        title: 'Avaliações no Google Meu Negócio aumentam agendamentos locais',
        source: 'Portal Negócios',
        url: 'https://portalnegocios.com.br/materia-real-gmn-2026',
      },
    ],
  });

  try {
    const storage = createStorage({
      dataDir: tmpDir,
      isVercel: false,
      databaseUrl: '',
      kvUrl: '',
      kvToken: '',
    });
    const app = createApiApp({
      storage,
      sessionSecret: 'fallback-resilience-secret-123',
      genAiClient: mockAi,
      searchArticles: mockSearchArticles,
    });

    await withServer(app, async (baseUrl) => {
      const regRes = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Admin Fallback',
          username: 'admin.fallback',
          password: 'Password@123',
        }),
      });
      const { token } = (await regRes.json()) as { token: string };
      const headers = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      };

      // 1. First request hits grounding 429, then curation timeout -> falls back to direct real articles
      const res1 = await fetch(`${baseUrl}/api/arguments/research`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ niche: 'Estética', topics: 'site próprio' }),
      });
      assert.equal(res1.status, 200);
      const data1 = (await res1.json()) as {
        candidates: Array<{ head: string; summary: string; sourceLink: string }>;
        aiCurated: boolean;
        searchProvider: string;
      };
      assert.equal(data1.aiCurated, false);
      assert.equal(data1.searchProvider, 'google_news_rss');
      assert.equal(data1.candidates.length, 2);
      assert.equal(
        data1.candidates[0].sourceLink,
        'https://sebrae.com.br/materia-real-estetica-site-2026',
      );
      assert.ok(data1.candidates[0].summary.includes('Sebrae Nacional'));
      assert.equal(calls.filter((c) => c.hasTools).length, 1);

      // 2. Second request with new topic skips grounding completely thanks to 6h cooldown
      const res2 = await fetch(`${baseUrl}/api/arguments/research`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ niche: 'Odontologia', topics: 'avaliações Google' }),
      });
      assert.equal(res2.status, 200);
      assert.equal(calls.filter((c) => c.hasTools).length, 1);
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Vercel serverless entry point (api/index.ts) exports a valid Express request handler', async () => {
  const mod = await import('../api/index.js');
  assert.equal(typeof mod.default, 'function');
});
