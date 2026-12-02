import 'dotenv/config';
import crypto from 'node:crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import type {
  ArgumentCandidate,
  Lead,
  LeadList,
  RawGooglePlace,
  SocialLinks,
  UserPermissions,
  UserProfilePublic,
  WorkspaceSummary,
} from '../src/types/lead.js';
import {
  analyzePlaceForLead,
  buildSuggestedWhatsAppMessage,
  evaluateSocialStatus,
  recommendServices,
  sanitizeHttpUrl,
} from '../src/utils/leadAudit.js';
import { INITIAL_LEADS, INITIAL_LISTS } from '../src/data/presetLists.js';
import {
  CRM_STATE_VERSION,
  DEFAULT_WORKSPACE_ID,
  deleteListFromState,
  normalizePersistedState,
  type CrmPersistedState,
} from '../src/utils/crmState.js';
import {
  isAdminRole,
  normalizePermissions,
  normalizeUsername,
  validateStrongPassword,
  validateUsername,
} from '../src/utils/authUtils.js';
import {
  createSeedState,
  createStorage,
  type LeadRadarStorage,
  type StoredUser,
  type WorkspaceRecord,
} from './storage.js';
import {
  searchRealBrazilianArticles,
  type WebSearchResult,
} from './webSearch.js';

export interface GenAiClientLike {
  models: {
    generateContent(params: {
      model: string;
      contents: string;
      config?: Record<string, unknown>;
    }): Promise<{ text?: string; candidates?: unknown[] }>;
  };
}

export interface CreateApiAppOptions {
  storage?: LeadRadarStorage;
  sessionSecret?: string;
  geminiModel?: string;
  genAiClient?: GenAiClientLike | null;
  searchArticles?: (niche: string, topics: string) => Promise<WebSearchResult>;
}

const SESSION_COOKIE_NAME = 'leadradar_session';
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days
const SESSION_TTL_MS = SESSION_TTL_SECONDS * 1000;

interface SessionPayload {
  uid: string;
  name?: string;
  username: string;
  role?: string;
  permissions?: UserPermissions;
  workspaceId?: string;
  workspaceName?: string;
  isPlatformOwner?: boolean;
  createdAt?: string;
  exp: number;
  nonce: string;
}

function resolveSessionSecret(explicit?: string): string {
  const configured = (explicit ?? process.env.AUTH_SESSION_SECRET ?? '').trim();
  if (configured) {
    return configured;
  }

  // On Vercel serverless, derive a deterministic fallback from stable project env vars so
  // concurrent lambda instances share the same signing key even before AUTH_SESSION_SECRET is set.
  if (process.env.VERCEL) {
    const seedMaterial = [
      process.env.VERCEL_PROJECT_ID,
      process.env.VERCEL_ORG_ID,
      process.env.VERCEL_PROJECT_PRODUCTION_URL,
      process.env.KV_REST_API_URL,
      process.env.UPSTASH_REDIS_REST_URL,
      process.env.GEMINI_API_KEY,
      process.env.GOOGLE_MAPS_API_KEY,
      'leadradar-gmn-vercel-session-fallback-v1',
    ]
      .filter(Boolean)
      .join('|');

    return crypto.createHash('sha256').update(seedMaterial).digest('hex');
  }

  return crypto.randomBytes(32).toString('hex');
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!cookieHeader) return cookies;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const rawVal = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      cookies[key] = decodeURIComponent(rawVal);
    } catch {
      cookies[key] = rawVal;
    }
  }
  return cookies;
}

function isHttpsRequest(req: Request): boolean {
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  return Boolean(process.env.VERCEL || req.secure || forwardedProto === 'https');
}

function setSessionCookie(req: Request, res: Response, token: string): void {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${SESSION_TTL_SECONDS}`,
  ];
  if (isHttpsRequest(req)) {
    parts.push('Secure');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(req: Request, res: Response): void {
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
  ];
  if (isHttpsRequest(req)) {
    parts.push('Secure');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function toPublicUser(u: StoredUser, workspaceName?: string): UserProfilePublic {
  return {
    id: u.id,
    name: u.name,
    username: u.username,
    role: u.role,
    permissions: normalizePermissions(u.permissions, u.role),
    createdAt: u.createdAt,
    workspaceId: u.workspaceId || DEFAULT_WORKSPACE_ID,
    workspaceName: workspaceName || 'Conta Principal',
    isPlatformOwner: Boolean(u.isPlatformOwner),
  };
}

function hashPassword(password: string, salt?: string): { salt: string; passwordHash: string } {
  const actualSalt = salt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, actualSalt, 64).toString('hex');
  return { salt: actualSalt, passwordHash: derived };
}

function verifyPassword(password: string, salt: string, expectedHash: string): boolean {
  if (!salt || !expectedHash) return false;
  const actual = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHash, 'hex');
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

function getMapsApiKey(): string {
  return (process.env.GOOGLE_MAPS_API_KEY || process.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();
}

function getGenAiClient(override?: GenAiClientLike | null): GenAiClientLike | null {
  if (override !== undefined) return override;
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return null;
  return new GoogleGenAI({ apiKey }) as unknown as GenAiClientLike;
}

const GEMINI_FREE_FALLBACK_MODELS = ['gemini-3.8-flash', 'gemini-3.5-flash-lite'] as const;
const GEMINI_CALL_TIMEOUT_MS = 18_000;

async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`Timeout após ${Math.round(ms / 1000)}s em ${label}`));
        }, ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function isGeminiQuotaError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err || '')).toLowerCase();
  const status = (err as { status?: number; code?: number })?.status ??
    (err as { status?: number; code?: number })?.code;
  return (
    status === 429 ||
    msg.includes('429') ||
    msg.includes('resource_exhausted') ||
    msg.includes('quota') ||
    msg.includes('rate limit') ||
    msg.includes('rate-limit')
  );
}

function isGeminiRetryableError(err: unknown): boolean {
  if (isGeminiQuotaError(err)) return true;
  const msg = (err instanceof Error ? err.message : String(err || '')).toLowerCase();
  const status = (err as { status?: number; code?: number })?.status ??
    (err as { status?: number; code?: number })?.code;
  return (
    status === 404 ||
    status === 400 ||
    status === 500 ||
    status === 502 ||
    status === 503 ||
    status === 504 ||
    msg.includes('not found') ||
    msg.includes('not supported') ||
    msg.includes('not available') ||
    msg.includes('overloaded') ||
    msg.includes('timeout') ||
    msg.includes('timed out') ||
    msg.includes('aborted')
  );
}

function supportsLowThinking(model: string): boolean {
  const m = model.toLowerCase();
  return m.includes('gemini-4') || m.includes('gemini-3.8') || m.includes('gemini-3.6');
}

async function generateWithFreeTierFallback(
  ai: GenAiClientLike,
  params: {
    primaryModel: string;
    candidateModels?: string[];
    groundedPrompt: string;
    ungroundedPrompt?: string;
    tryGrounding: boolean;
    allowUngroundedFallback: boolean;
    timeoutMs?: number;
  },
): Promise<{
  response: { text?: string; candidates?: unknown[] };
  usedGrounding: boolean;
  modelUsed: string;
}> {
  const candidateModels = Array.from(
    new Set(params.candidateModels ?? [params.primaryModel, ...GEMINI_FREE_FALLBACK_MODELS]),
  );
  const timeoutMs = params.timeoutMs ?? GEMINI_CALL_TIMEOUT_MS;

  let lastError: unknown;

  // 1. Try grounded call first (works automatically when project has Tier 1 / billing enabled)
  if (params.tryGrounding) {
    try {
      const config: Record<string, unknown> = {
        tools: [{ googleSearch: {} }],
      };
      if (supportsLowThinking(params.primaryModel)) {
        config.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
      }
      const response = await withTimeout(
        ai.models.generateContent({
          model: params.primaryModel,
          contents: params.groundedPrompt,
          config,
        }),
        timeoutMs,
        `Gemini grounding (${params.primaryModel})`,
      );
      return { response, usedGrounding: true, modelUsed: params.primaryModel };
    } catch (err) {
      lastError = err;
      if (!params.allowUngroundedFallback || !isGeminiRetryableError(err)) {
        throw err;
      }
    }
  }

  // 2. Ungrounded Free-Tier fallback (Gemini Free Tier allows text generation without Google Search grounding)
  const textPrompt = params.ungroundedPrompt ?? params.groundedPrompt;
  for (const model of candidateModels) {
    try {
      const config: Record<string, unknown> = {};
      if (supportsLowThinking(model)) {
        config.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
      }
      const response = await withTimeout(
        ai.models.generateContent({
          model,
          contents: textPrompt,
          ...(Object.keys(config).length > 0 ? { config } : {}),
        }),
        timeoutMs,
        `Gemini (${model})`,
      );
      return { response, usedGrounding: false, modelUsed: model };
    } catch (err) {
      lastError = err;
      if (!isGeminiRetryableError(err)) {
        throw err;
      }
    }
  }

  throw lastError;
}

function collectGroundingUrls(response: unknown): Array<{ title: string; uri: string }> {
  const found: Array<{ title: string; uri: string }> = [];
  const seen = new Set<string>();
  const r = response as {
    candidates?: Array<{
      groundingMetadata?: {
        groundingChunks?: Array<{ web?: { uri?: string; title?: string } }>;
      };
    }>;
  };
  const chunks = r?.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
  for (const ch of chunks) {
    const safe = sanitizeHttpUrl(ch?.web?.uri);
    if (safe && !seen.has(safe)) {
      seen.add(safe);
      found.push({ title: ch?.web?.title || '', uri: safe });
    }
  }
  return found;
}

function extractUrlsFromText(text: string): string[] {
  const matches = text.match(/https?:\/\/[^\s"'<>)\]]+/gi) || [];
  const cleaned: string[] = [];
  const seen = new Set<string>();
  for (const m of matches) {
    const stripped = m.replace(/[.,;:!?]+$/, '');
    const safe = sanitizeHttpUrl(stripped);
    if (safe && !seen.has(safe)) {
      seen.add(safe);
      cleaned.push(safe);
    }
  }
  return cleaned;
}

function buildPlacesFieldMask(prefix: 'places.' | ''): string {
  const fields = [
    'id',
    'displayName',
    'formattedAddress',
    'nationalPhoneNumber',
    'internationalPhoneNumber',
    'websiteUri',
    'rating',
    'userRatingCount',
    'googleMapsUri',
    'location',
    'currentOpeningHours',
    'regularOpeningHours',
    'utcOffsetMinutes',
    'pureServiceAreaBusiness',
    'photos',
    'reviews',
    'businessStatus',
    'primaryTypeDisplayName',
  ];
  return fields.map((f) => `${prefix}${f}`).join(',');
}

function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<void> | void,
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

export function createApiApp(options: CreateApiAppOptions = {}): express.Express {
  const storage = options.storage ?? createStorage();
  const sessionSecret = resolveSessionSecret(options.sessionSecret);
  const geminiModel = (options.geminiModel ?? process.env.GEMINI_MODEL ?? 'gemini-4-hydrogen').trim();

  const revokedTokens = new Set<string>();
  // Remember when Google Search Grounding returned 429 on a Free-Tier Gemini key so
  // subsequent research calls jump straight to real web article search without wasting latency.
  let groundingBlockedUntil = 0;
  const GROUNDING_COOLDOWN_MS = 1000 * 60 * 60 * 6; // 6 hours

  // 30-minute in-memory cache for guided FAQ research to conserve tokens
  const researchCache = new Map<
    string,
    {
      expiresAt: number;
      candidates: ArgumentCandidate[];
      usedGrounding: boolean;
      searchProvider: string;
      aiCurated: boolean;
    }
  >();

  async function ensureDefaultWorkspace(preferredName?: string): Promise<WorkspaceRecord[]> {
    const workspaces = await storage.readWorkspaces();
    if (workspaces.some((w) => w.id === DEFAULT_WORKSPACE_ID)) {
      return workspaces;
    }
    const defaultWs: WorkspaceRecord = {
      id: DEFAULT_WORKSPACE_ID,
      name: (preferredName || 'Conta Principal').trim() || 'Conta Principal',
      createdAt: new Date().toISOString(),
      isPlatformDefault: true,
    };
    const next = [defaultWs, ...workspaces];
    await storage.writeWorkspaces(next);
    return next;
  }

  async function resolveWorkspaceName(workspaceId: string): Promise<string> {
    const workspaces = await storage.readWorkspaces();
    const found = workspaces.find((w) => w.id === workspaceId);
    if (found) return found.name;
    return workspaceId === DEFAULT_WORKSPACE_ID ? 'Conta Principal' : workspaceId;
  }

  async function readUsersWithBootstrap(): Promise<StoredUser[]> {
    const users = await storage.readUsers();
    const envUsername = normalizeUsername(process.env.ADMIN_USERNAME || '');
    const envPassword = process.env.ADMIN_PASSWORD || '';

    if (
      envUsername &&
      envPassword &&
      validateUsername(envUsername).valid &&
      !users.some((u) => u.username === envUsername)
    ) {
      await ensureDefaultWorkspace();
      const deterministicSalt = crypto
        .createHash('sha256')
        .update(`leadradar-admin-salt:${envUsername}:${sessionSecret}`)
        .digest('hex')
        .slice(0, 32);
      const { salt, passwordHash } = hashPassword(envPassword, deterministicSalt);
      const deterministicId = `usr-admin-${crypto
        .createHash('sha256')
        .update(envUsername)
        .digest('hex')
        .slice(0, 12)}`;

      const adminUser: StoredUser = {
        id: deterministicId,
        name: (process.env.ADMIN_NAME || 'Administrador').trim() || 'Administrador',
        username: envUsername,
        role: 'Administrador',
        permissions: normalizePermissions(undefined, 'Administrador'),
        workspaceId: DEFAULT_WORKSPACE_ID,
        isPlatformOwner: true,
        salt,
        passwordHash,
        createdAt: new Date().toISOString(),
      };

      const nextUsers = [adminUser, ...users];
      await storage.writeUsers(nextUsers);
      return nextUsers;
    }

    return users;
  }

  function signSessionToken(user: StoredUser, workspaceName?: string): string {
    const publicUser = toPublicUser(user, workspaceName);
    const payloadObj: SessionPayload = {
      uid: publicUser.id,
      name: publicUser.name,
      username: publicUser.username,
      role: publicUser.role,
      permissions: publicUser.permissions,
      workspaceId: publicUser.workspaceId,
      workspaceName: publicUser.workspaceName,
      isPlatformOwner: publicUser.isPlatformOwner,
      createdAt: publicUser.createdAt,
      exp: Date.now() + SESSION_TTL_MS,
      nonce: crypto.randomBytes(8).toString('hex'),
    };

    const payload = Buffer.from(JSON.stringify(payloadObj), 'utf-8').toString('base64url');
    const sig = crypto.createHmac('sha256', sessionSecret).update(payload).digest('base64url');
    return `${payload}.${sig}`;
  }

  async function verifySessionToken(
    token: string | undefined,
    preloadedUsers?: StoredUser[],
  ): Promise<{ user: StoredUser; workspaceName: string } | null> {
    if (!token || revokedTokens.has(token)) return null;
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [payloadB64, sig] = parts;
    const expectedSig = crypto
      .createHmac('sha256', sessionSecret)
      .update(payloadB64)
      .digest('base64url');

    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }

    try {
      const parsed = JSON.parse(
        Buffer.from(payloadB64, 'base64url').toString('utf-8'),
      ) as Partial<SessionPayload>;
      if (!parsed.uid || !parsed.exp || Date.now() > parsed.exp) return null;

      const users = preloadedUsers ?? (await readUsersWithBootstrap());
      const found = users.find((u) => u.id === parsed.uid);
      if (found) {
        const wsName = await resolveWorkspaceName(found.workspaceId || DEFAULT_WORKSPACE_ID);
        return { user: found, workspaceName: wsName };
      }

      // On ephemeral serverless cold starts without a persistent DB/KV, keep verified signed sessions alive
      // instead of logging the user out or asking to recreate the Admin account mid-work.
      if (storage.mode === 'ephemeral' && users.length === 0 && parsed.username) {
        const fallbackRole = isAdminRole(parsed.role) ? 'Administrador' : 'Vendedor';
        const fallbackWsId = parsed.workspaceId || DEFAULT_WORKSPACE_ID;
        const fallbackWsName = parsed.workspaceName || 'Conta Principal';
        return {
          user: {
            id: parsed.uid,
            name: parsed.name || parsed.username,
            username: parsed.username,
            role: fallbackRole,
            permissions: normalizePermissions(parsed.permissions, fallbackRole),
            workspaceId: fallbackWsId,
            isPlatformOwner: Boolean(parsed.isPlatformOwner),
            salt: '',
            passwordHash: '',
            createdAt: parsed.createdAt || new Date().toISOString(),
          },
          workspaceName: fallbackWsName,
        };
      }

      return null;
    } catch {
      return null;
    }
  }

  function extractSessionToken(req: Request): string | undefined {
    const auth = req.headers.authorization;
    if (auth && auth.startsWith('Bearer ')) {
      const bearer = auth.slice(7).trim();
      if (bearer) return bearer;
    }
    const cookies = parseCookies(req.headers.cookie);
    const cookieToken = cookies[SESSION_COOKIE_NAME];
    return cookieToken ? cookieToken.trim() : undefined;
  }

  async function requireAuth(req: Request, res: Response): Promise<StoredUser | null> {
    const verified = await verifySessionToken(extractSessionToken(req));
    if (!verified) {
      res.status(401).json({ error: 'Sessão não autenticada. Faça login para continuar.' });
      return null;
    }
    return verified.user;
  }

  async function requirePermission(
    req: Request,
    res: Response,
    permKey: keyof UserPermissions,
  ): Promise<StoredUser | null> {
    const current = await requireAuth(req, res);
    if (!current) return null;
    if (isAdminRole(current.role)) return current;
    const perms = normalizePermissions(current.permissions, current.role);
    if (!perms[permKey]) {
      res.status(403).json({
        error: 'Seu perfil não possui permissão para executar esta ação. Solicite ao Administrador.',
      });
      return null;
    }
    return current;
  }

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '4mb' }));

  // Prevent CDN/browser caching of private authenticated API responses
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  // Public health check for Vercel monitoring & live Upstash connectivity test (?ping=1)
  app.get(
    '/api/health',
    asyncHandler(async (req, res) => {
      const shouldPing = req.query.ping === '1' || req.query.ping === 'true';
      const pingResult = shouldPing ? await storage.ping() : null;
      const ok = pingResult ? pingResult.ok : true;

      res.status(ok ? 200 : 503).json({
        ok,
        storageMode: storage.mode,
        isPersistent: storage.isPersistent,
        ...(storage.keyPrefix ? { keyPrefix: storage.keyPrefix } : {}),
        ...(pingResult
          ? { dbConnected: pingResult.ok, ...(pingResult.error ? { dbError: pingResult.error } : {}) }
          : {}),
        runtime: process.env.VERCEL ? 'vercel' : 'node',
      });
    }),
  );

  // Runtime config endpoint (requires authentication; never exposes Gemini key)
  app.get(
    '/api/config',
    asyncHandler(async (req, res) => {
      const current = await requireAuth(req, res);
      if (!current) return;
      const mapsKey = getMapsApiKey();
      res.json({
        hasMapsKey: Boolean(mapsKey),
        mapsApiKey: mapsKey || null,
        hasGeminiKey: Boolean((process.env.GEMINI_API_KEY || '').trim()),
        storageMode: storage.mode,
        isPersistent: storage.isPersistent,
        workspaceId: current.workspaceId || DEFAULT_WORKSPACE_ID,
      });
    }),
  );

  // =========================================================================
  // AUTH, SESSIONS (HttpOnly Cookie + Bearer) & WORKSPACE PROFILES
  // =========================================================================
  app.get(
    '/api/auth/status',
    asyncHandler(async (req, res) => {
      const users = await readUsersWithBootstrap();
      const token = extractSessionToken(req);
      const verified = await verifySessionToken(token, users);
      const hasProfiles = users.length > 0 || Boolean(verified);

      res.json({
        hasProfiles,
        profileCount: Math.max(users.length, verified ? 1 : 0),
        currentUser: verified ? toPublicUser(verified.user, verified.workspaceName) : null,
        ...(verified && token ? { token } : {}),
        storageMode: storage.mode,
        isPersistent: storage.isPersistent,
      });
    }),
  );

  app.post(
    '/api/auth/register',
    asyncHandler(async (req, res) => {
      const { name, username, password, role, permissions, workspaceName } = (req.body || {}) as {
        name?: string;
        username?: string;
        password?: string;
        role?: string;
        permissions?: Partial<UserPermissions>;
        workspaceName?: string;
      };

      const users = await readUsersWithBootstrap();
      const isFirstRunSetup = users.length === 0;
      let targetWorkspaceId = DEFAULT_WORKSPACE_ID;

      // Once the first Admin exists, only an authenticated Administrator can create new profiles in their workspace
      if (!isFirstRunSetup) {
        const actor = await requireAuth(req, res);
        if (!actor) return;
        if (!isAdminRole(actor.role)) {
          res.status(403).json({
            error: 'Apenas o Administrador pode cadastrar novos perfis de usuário.',
          });
          return;
        }
        targetWorkspaceId = actor.workspaceId || DEFAULT_WORKSPACE_ID;
      }

      const cleanName = (name || '').trim();
      if (cleanName.length < 2 || cleanName.length > 80) {
        res.status(400).json({ error: 'Informe um nome completo válido (2 a 80 caracteres).' });
        return;
      }

      const userCheck = validateUsername(username || '');
      if (!userCheck.valid) {
        res.status(400).json({ error: userCheck.message });
        return;
      }

      const passCheck = validateStrongPassword(password || '');
      if (!passCheck.valid) {
        res.status(400).json({ error: passCheck.message });
        return;
      }

      const cleanUsername = normalizeUsername(username || '');
      if (users.some((u) => u.username === cleanUsername)) {
        res.status(409).json({ error: 'Este nome de usuário já está cadastrado.' });
        return;
      }

      if (isFirstRunSetup) {
        await ensureDefaultWorkspace(workspaceName || 'Conta Principal');
      }

      const resolvedRole = isFirstRunSetup
        ? 'Administrador'
        : isAdminRole(role)
          ? 'Administrador'
          : 'Vendedor';

      const { salt, passwordHash } = hashPassword(password || '');
      const newUser: StoredUser = {
        id: `usr-${crypto.randomUUID()}`,
        name: cleanName,
        username: cleanUsername,
        role: resolvedRole,
        permissions: normalizePermissions(permissions, resolvedRole),
        workspaceId: targetWorkspaceId,
        isPlatformOwner: isFirstRunSetup,
        salt,
        passwordHash,
        createdAt: new Date().toISOString(),
      };

      const updatedUsers = [...users, newUser];
      await storage.writeUsers(updatedUsers);

      const resolvedWsName = await resolveWorkspaceName(targetWorkspaceId);
      const token = isFirstRunSetup ? signSessionToken(newUser, resolvedWsName) : undefined;
      if (token) {
        setSessionCookie(req, res, token);
      }

      res.status(201).json({
        ...(token ? { token } : {}),
        user: toPublicUser(newUser, resolvedWsName),
        profileCount: updatedUsers.filter((u) => u.workspaceId === targetWorkspaceId).length,
      });
    }),
  );

  app.post(
    '/api/auth/login',
    asyncHandler(async (req, res) => {
      const { username, password } = (req.body || {}) as { username?: string; password?: string };
      const cleanUsername = normalizeUsername(username || '');
      if (!cleanUsername || !password) {
        res.status(400).json({ error: 'Informe usuário e senha para entrar.' });
        return;
      }

      const users = await readUsersWithBootstrap();
      const user = users.find((u) => u.username === cleanUsername);
      if (!user || !verifyPassword(password, user.salt, user.passwordHash)) {
        res.status(401).json({ error: 'Usuário ou senha inválidos.' });
        return;
      }

      const wsName = await resolveWorkspaceName(user.workspaceId || DEFAULT_WORKSPACE_ID);
      const token = signSessionToken(user, wsName);
      setSessionCookie(req, res, token);

      res.json({
        token,
        user: toPublicUser(user, wsName),
      });
    }),
  );

  app.post('/api/auth/logout', (req, res) => {
    const token = extractSessionToken(req);
    if (token) {
      revokedTokens.add(token);
    }
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  app.get(
    '/api/auth/profiles',
    asyncHandler(async (req, res) => {
      const current = await requireAuth(req, res);
      if (!current) return;
      if (!isAdminRole(current.role)) {
        res.status(403).json({ error: 'Apenas o Administrador pode listar todos os perfis da equipe.' });
        return;
      }
      const wsId = current.workspaceId || DEFAULT_WORKSPACE_ID;
      const wsName = await resolveWorkspaceName(wsId);
      const users = await readUsersWithBootstrap();
      const workspaceUsers = users.filter((u) => (u.workspaceId || DEFAULT_WORKSPACE_ID) === wsId);
      res.json({ profiles: workspaceUsers.map((u) => toPublicUser(u, wsName)) });
    }),
  );

  app.patch(
    '/api/auth/profiles/:profileId/permissions',
    asyncHandler(async (req, res) => {
      const current = await requireAuth(req, res);
      if (!current) return;
      if (!isAdminRole(current.role)) {
        res.status(403).json({ error: 'Apenas o Administrador pode editar permissões de usuários.' });
        return;
      }

      const { profileId } = req.params;
      if (profileId === current.id) {
        res.status(400).json({
          error: 'Não é permitido restringir as permissões do próprio perfil Administrador conectado.',
        });
        return;
      }

      const { role, permissions } = (req.body || {}) as {
        role?: string;
        permissions?: Partial<UserPermissions>;
      };

      const wsId = current.workspaceId || DEFAULT_WORKSPACE_ID;
      const wsName = await resolveWorkspaceName(wsId);
      const users = await readUsersWithBootstrap();
      const target = users.find(
        (u) => u.id === profileId && (u.workspaceId || DEFAULT_WORKSPACE_ID) === wsId,
      );
      if (!target) {
        res.status(404).json({ error: 'Perfil não encontrado nesta conta.' });
        return;
      }

      const nextRole = role ? (isAdminRole(role) ? 'Administrador' : 'Vendedor') : target.role;
      const nextPermissions = normalizePermissions(permissions ?? target.permissions, nextRole);

      const updatedUsers = users.map((u) =>
        u.id === profileId ? { ...u, role: nextRole, permissions: nextPermissions } : u,
      );
      await storage.writeUsers(updatedUsers);

      const updatedTarget = updatedUsers.find((u) => u.id === profileId)!;
      const workspaceUsers = updatedUsers.filter(
        (u) => (u.workspaceId || DEFAULT_WORKSPACE_ID) === wsId,
      );
      res.json({
        ok: true,
        user: toPublicUser(updatedTarget, wsName),
        profiles: workspaceUsers.map((u) => toPublicUser(u, wsName)),
      });
    }),
  );

  app.post(
    '/api/auth/change-password',
    asyncHandler(async (req, res) => {
      const current = await requireAuth(req, res);
      if (!current) return;

      const { currentPassword, newPassword } = (req.body || {}) as {
        currentPassword?: string;
        newPassword?: string;
      };

      if (!currentPassword || !verifyPassword(currentPassword, current.salt, current.passwordHash)) {
        res.status(400).json({ error: 'A senha atual está incorreta.' });
        return;
      }

      const check = validateStrongPassword(newPassword || '');
      if (!check.valid) {
        res.status(400).json({ error: check.message });
        return;
      }

      const users = await readUsersWithBootstrap();
      const { salt, passwordHash } = hashPassword(newPassword || '');
      const updated = users.map((u) =>
        u.id === current.id ? { ...u, salt, passwordHash } : u,
      );
      await storage.writeUsers(updated);
      res.json({ ok: true });
    }),
  );

  app.delete(
    '/api/auth/profiles/:profileId',
    asyncHandler(async (req, res) => {
      const current = await requireAuth(req, res);
      if (!current) return;
      if (!isAdminRole(current.role)) {
        res.status(403).json({ error: 'Apenas perfis Administrador podem remover outros usuários.' });
        return;
      }
      const { profileId } = req.params;
      if (profileId === current.id) {
        res.status(400).json({ error: 'Não é possível excluir o perfil conectado no momento.' });
        return;
      }
      const wsId = current.workspaceId || DEFAULT_WORKSPACE_ID;
      const wsName = await resolveWorkspaceName(wsId);
      const users = await readUsersWithBootstrap();
      const target = users.find(
        (u) => u.id === profileId && (u.workspaceId || DEFAULT_WORKSPACE_ID) === wsId,
      );
      if (!target) {
        res.status(404).json({ error: 'Perfil não encontrado nesta conta.' });
        return;
      }
      const nextUsers = users.filter((u) => u.id !== profileId);
      await storage.writeUsers(nextUsers);
      const workspaceUsers = nextUsers.filter(
        (u) => (u.workspaceId || DEFAULT_WORKSPACE_ID) === wsId,
      );
      res.json({ ok: true, profiles: workspaceUsers.map((u) => toPublicUser(u, wsName)) });
    }),
  );

  // =========================================================================
  // MULTI-TENANT CLIENT WORKSPACES (Platform Owner Only — SaaS Accounts)
  // =========================================================================
  app.get(
    '/api/workspaces',
    asyncHandler(async (req, res) => {
      const current = await requireAuth(req, res);
      if (!current) return;
      if (!current.isPlatformOwner) {
        res.status(403).json({
          error: 'Apenas o Administrador principal da plataforma pode gerenciar contas de clientes.',
        });
        return;
      }

      const workspaces = await ensureDefaultWorkspace();
      const users = await readUsersWithBootstrap();

      const summaries: WorkspaceSummary[] = workspaces.map((ws) => {
        const members = users.filter((u) => (u.workspaceId || DEFAULT_WORKSPACE_ID) === ws.id);
        const primaryAdmin = members.find((u) => isAdminRole(u.role)) || members[0];
        return {
          ...ws,
          userCount: members.length,
          adminUsername: primaryAdmin?.username || null,
        };
      });

      res.json({ workspaces: summaries });
    }),
  );

  app.post(
    '/api/workspaces',
    asyncHandler(async (req, res) => {
      const current = await requireAuth(req, res);
      if (!current) return;
      if (!current.isPlatformOwner) {
        res.status(403).json({
          error: 'Apenas o Administrador principal da plataforma pode criar contas de clientes.',
        });
        return;
      }

      const { workspaceName, adminName, username, password, includeSampleData = false } =
        (req.body || {}) as {
          workspaceName?: string;
          adminName?: string;
          username?: string;
          password?: string;
          includeSampleData?: boolean;
        };

      const cleanWsName = (workspaceName || '').trim();
      if (cleanWsName.length < 2 || cleanWsName.length > 80) {
        res.status(400).json({ error: 'Informe o nome da conta/empresa do cliente (2 a 80 caracteres).' });
        return;
      }

      const cleanAdminName = (adminName || '').trim();
      if (cleanAdminName.length < 2 || cleanAdminName.length > 80) {
        res.status(400).json({ error: 'Informe o nome do responsável pela conta (2 a 80 caracteres).' });
        return;
      }

      const userCheck = validateUsername(username || '');
      if (!userCheck.valid) {
        res.status(400).json({ error: userCheck.message });
        return;
      }

      const passCheck = validateStrongPassword(password || '');
      if (!passCheck.valid) {
        res.status(400).json({ error: passCheck.message });
        return;
      }

      const users = await readUsersWithBootstrap();
      const cleanUsername = normalizeUsername(username || '');
      if (users.some((u) => u.username === cleanUsername)) {
        res.status(409).json({ error: 'Este nome de usuário já está em uso por outra conta.' });
        return;
      }

      const workspaces = await ensureDefaultWorkspace();
      const nowIso = new Date().toISOString();
      const newWorkspace: WorkspaceRecord = {
        id: `ws-${crypto.randomUUID().slice(0, 8)}`,
        name: cleanWsName,
        createdAt: nowIso,
        isPlatformDefault: false,
      };

      const { salt, passwordHash } = hashPassword(password || '');
      const clientAdmin: StoredUser = {
        id: `usr-${crypto.randomUUID()}`,
        name: cleanAdminName,
        username: cleanUsername,
        role: 'Administrador',
        permissions: normalizePermissions(undefined, 'Administrador'),
        workspaceId: newWorkspace.id,
        isPlatformOwner: false,
        salt,
        passwordHash,
        createdAt: nowIso,
      };

      const nextWorkspaces = [...workspaces, newWorkspace];
      const nextUsers = [...users, clientAdmin];
      await storage.writeWorkspaces(nextWorkspaces);
      await storage.writeUsers(nextUsers);
      await storage.writeState(createSeedState(Boolean(includeSampleData)), newWorkspace.id);

      res.status(201).json({
        workspace: {
          ...newWorkspace,
          userCount: 1,
          adminUsername: clientAdmin.username,
        } satisfies WorkspaceSummary,
        adminUser: toPublicUser(clientAdmin, newWorkspace.name),
      });
    }),
  );

  app.delete(
    '/api/workspaces/:workspaceId',
    asyncHandler(async (req, res) => {
      const current = await requireAuth(req, res);
      if (!current) return;
      if (!current.isPlatformOwner) {
        res.status(403).json({
          error: 'Apenas o Administrador principal da plataforma pode remover contas de clientes.',
        });
        return;
      }

      const { workspaceId } = req.params;
      if (workspaceId === DEFAULT_WORKSPACE_ID || workspaceId === current.workspaceId) {
        res.status(400).json({ error: 'Não é possível remover a conta principal da plataforma.' });
        return;
      }

      const workspaces = await ensureDefaultWorkspace();
      if (!workspaces.some((w) => w.id === workspaceId)) {
        res.status(404).json({ error: 'Conta de cliente não encontrada.' });
        return;
      }

      const nextWorkspaces = workspaces.filter((w) => w.id !== workspaceId);
      const users = await readUsersWithBootstrap();
      const nextUsers = users.filter((u) => (u.workspaceId || DEFAULT_WORKSPACE_ID) !== workspaceId);

      await storage.writeWorkspaces(nextWorkspaces);
      await storage.writeUsers(nextUsers);
      await storage.deleteState(workspaceId);

      res.json({ ok: true });
    }),
  );

  // =========================================================================
  // CRM STATE PERSISTENCE (Authenticated & Strictly Scoped by Workspace)
  // =========================================================================
  app.get(
    '/api/state',
    asyncHandler(async (req, res) => {
      const current = await requireAuth(req, res);
      if (!current) return;
      const wsId = current.workspaceId || DEFAULT_WORKSPACE_ID;
      const state = await storage.readState(wsId);
      res.json(state);
    }),
  );

  app.put(
    '/api/state',
    asyncHandler(async (req, res) => {
      const current = await requireAuth(req, res);
      if (!current) return;
      const body = (req.body || {}) as Partial<CrmPersistedState>;
      if (!Array.isArray(body.lists) || !Array.isArray(body.leads)) {
        res.status(400).json({ error: 'Payload inválido para persistência do CRM.' });
        return;
      }
      const wsId = current.workspaceId || DEFAULT_WORKSPACE_ID;
      const isDefault = wsId === DEFAULT_WORKSPACE_ID;
      const saved = await storage.readState(wsId);
      const nextState: CrmPersistedState = normalizePersistedState(
        {
          lists: body.lists,
          leads: body.leads,
          argumentsDb: Array.isArray(body.argumentsDb) ? body.argumentsDb : saved.argumentsDb,
          updatedAt:
            typeof body.updatedAt === 'number' && body.updatedAt > 0 ? body.updatedAt : Date.now(),
          version: CRM_STATE_VERSION,
        },
        isDefault ? INITIAL_LISTS : [],
        isDefault ? INITIAL_LEADS : [],
      );
      await storage.writeState(nextState, wsId);
      res.json({ ok: true, updatedAt: nextState.updatedAt });
    }),
  );

  app.delete(
    '/api/lists/:listId',
    asyncHandler(async (req, res) => {
      const current = await requirePermission(req, res, 'excluirListas');
      if (!current) return;
      const { listId } = req.params;
      const removeContactedLeads = req.query.removeContacted === 'true';
      const wsId = current.workspaceId || DEFAULT_WORKSPACE_ID;
      const saved = await storage.readState(wsId);
      const result = deleteListFromState(saved, listId, { removeContactedLeads });
      await storage.writeState(result.nextState, wsId);
      res.json({
        ok: true,
        updatedAt: result.nextState.updatedAt,
        removedLeadsCount: result.removedLeadsCount,
        preservedCrmLeadsCount: result.preservedCrmLeadsCount,
      });
    }),
  );

  // =========================================================================
  // GOOGLE PLACES API (NEW) — PROSPECTING & PLACE DETAILS REFRESH
  // =========================================================================
  app.post(
    '/api/places/prospect',
    asyncHandler(async (req, res) => {
      const current = await requirePermission(req, res, 'novaColeta');
      if (!current) return;
      const { niche, segment, city, pageSize = 15, onlyWithoutSite = false } = (req.body || {}) as {
        niche?: string;
        segment?: string;
        city?: string;
        pageSize?: number;
        onlyWithoutSite?: boolean;
      };

      const cleanNiche = (niche || '').trim();
      const cleanSegment = (segment || '').trim();
      const cleanCity = (city || '').trim();

      if (!cleanNiche || !cleanCity) {
        res.status(400).json({
          error: 'Informe o nicho/segmento e a cidade/região para buscar no Google Meu Negócio.',
        });
        return;
      }

      const mapsApiKey = getMapsApiKey();
      if (!mapsApiKey) {
        res.status(503).json({
          error: 'Chave da API do Google Maps não encontrada no servidor (variável GOOGLE_MAPS_API_KEY).',
        });
        return;
      }

      const queryParts = [cleanSegment ? `${cleanNiche} ${cleanSegment}` : cleanNiche, 'em', cleanCity];
      const textQuery = queryParts.join(' ');

      try {
        const response = await fetch('https://places.googleapis.com/v1/places:searchText', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Goog-Api-Key': mapsApiKey,
            'X-Goog-FieldMask': buildPlacesFieldMask('places.'),
          },
          body: JSON.stringify({
            textQuery,
            languageCode: 'pt-BR',
            regionCode: 'BR',
            pageSize: Math.min(20, Math.max(5, Number(pageSize) || 15)),
          }),
        });

        const payload = (await response.json()) as {
          places?: RawGooglePlace[];
          error?: { status?: string; message?: string; code?: number };
        };

        if (!response.ok) {
          const isQuota =
            response.status === 429 ||
            payload?.error?.status === 'RESOURCE_EXHAUSTED' ||
            String(payload?.error?.message || '').toLowerCase().includes('quota');

          if (isQuota) {
            res.status(429).json({
              quotaExceeded: true,
              error: 'Cota do Google Maps Platform atingida.',
            });
            return;
          }

          res.status(response.status).json({
            error: payload?.error?.message || `Erro ao consultar Google Places API (${response.status}).`,
          });
          return;
        }

        const listId = `lista-${Date.now()}`;
        const rawPlaces = Array.isArray(payload.places) ? payload.places : [];
        let analyzedLeads = rawPlaces.map((place) =>
          analyzePlaceForLead(place, {
            niche: cleanNiche,
            city: cleanCity,
            listId,
          }),
        );

        if (onlyWithoutSite) {
          analyzedLeads = analyzedLeads.filter((l) => l.websiteStatus !== 'proprio');
        }

        const newList: LeadList = {
          id: listId,
          name: `${cleanSegment ? `${cleanNiche} (${cleanSegment})` : cleanNiche} · ${cleanCity}`,
          niche: cleanNiche,
          city: cleanCity,
          description: `Coleta via Google Meu Negócio (${analyzedLeads.length} empresa(s) encontrada(s)).`,
          createdAt: new Date().toISOString(),
          source: 'google_places',
        };

        const wsId = current.workspaceId || DEFAULT_WORKSPACE_ID;
        const state = await storage.readState(wsId);
        const existingIds = new Set(state.leads.map((l) => l.id));
        const newUniqueLeads = analyzedLeads.filter((l) => !existingIds.has(l.id));
        const skippedCount = analyzedLeads.length - newUniqueLeads.length;

        state.lists = [newList, ...state.lists];
        state.leads = [...newUniqueLeads, ...state.leads];
        state.updatedAt = Date.now();
        await storage.writeState(state, wsId);

        res.json({
          list: newList,
          leads: newUniqueLeads,
          totalFound: analyzedLeads.length,
          skippedDuplicates: skippedCount,
        });
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Falha de rede ao consultar Google Meu Negócio.',
        });
      }
    }),
  );

  // Refresh a single lead directly from Google Place Details (New) for accurate photos/hours/status
  app.post(
    '/api/places/refresh-lead',
    asyncHandler(async (req, res) => {
      const current = await requireAuth(req, res);
      if (!current) return;
      const { placeId, niche, city, listId } = (req.body || {}) as {
        placeId?: string;
        niche?: string;
        city?: string;
        listId?: string;
      };

      const cleanPlaceId = (placeId || '').trim();
      if (!/^[A-Za-z0-9_-]{8,140}$/.test(cleanPlaceId)) {
        res.status(400).json({ error: 'Esta empresa não possui Place ID do Google válido para re-auditoria.' });
        return;
      }

      const mapsApiKey = getMapsApiKey();
      if (!mapsApiKey) {
        res.status(503).json({
          error: 'Chave da API do Google Maps não configurada no servidor (variável GOOGLE_MAPS_API_KEY).',
        });
        return;
      }

      try {
        const response = await fetch(
          `https://places.googleapis.com/v1/places/${encodeURIComponent(cleanPlaceId)}?languageCode=pt-BR&regionCode=BR`,
          {
            method: 'GET',
            headers: {
              'X-Goog-Api-Key': mapsApiKey,
              'X-Goog-FieldMask': buildPlacesFieldMask(''),
            },
          },
        );

        const payload = (await response.json()) as RawGooglePlace & {
          error?: { status?: string; message?: string };
        };

        if (!response.ok) {
          if (response.status === 429 || payload?.error?.status === 'RESOURCE_EXHAUSTED') {
            res.status(429).json({ quotaExceeded: true, error: 'Cota do Google Maps Platform atingida.' });
            return;
          }
          res.status(response.status).json({
            error: payload?.error?.message || 'Não foi possível revalidar esta ficha no Google.',
          });
          return;
        }

        const fresh = analyzePlaceForLead(payload, {
          niche: niche || 'Geral',
          city: city || '',
          listId: listId || 'crm-avulso',
        });

        res.json({
          audit: {
            photoCount: fresh.photoCount,
            hasHours: fresh.hasHours,
            openingHours: fresh.openingHours,
            businessStatus: fresh.businessStatus,
            pureServiceAreaBusiness: fresh.pureServiceAreaBusiness,
            serviceModel: fresh.serviceModel,
            utcOffsetMinutes: fresh.utcOffsetMinutes,
            rating: fresh.rating,
            reviewCount: fresh.reviewCount,
            gmnFreshness: fresh.gmnFreshness,
            gmnLastUpdateLabel: fresh.gmnLastUpdateLabel,
            gmnLastReviewDays: fresh.gmnLastReviewDays,
            website: fresh.website,
            websiteStatus: fresh.websiteStatus,
            phone: fresh.phone,
            address: fresh.address,
            recommendedServices: fresh.recommendedServices,
          },
        });
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Erro de rede ao revalidar ficha GMN.',
        });
      }
    }),
  );

  // =========================================================================
  // TOKEN-ECONOMICAL SINGLE-PASS SOCIAL AUDIT (Gemini + Google Search Grounding)
  // =========================================================================
  app.post(
    '/api/leads/enrich-social',
    asyncHandler(async (req, res) => {
      const current = await requireAuth(req, res);
      if (!current) return;
      const { leadId, name, city, website } = (req.body || {}) as {
        leadId?: string;
        name?: string;
        city?: string;
        website?: string | null;
      };

      if (!name || !city) {
        res.status(400).json({ error: 'Nome e cidade da empresa são obrigatórios para auditar redes.' });
        return;
      }

      const ai = getGenAiClient(options.genAiClient);
      if (!ai) {
        res.status(503).json({
          error: 'Chave da API Gemini não configurada no servidor (variável de ambiente GEMINI_API_KEY).',
        });
        return;
      }

      try {
        const { response: searchResponse } = await generateWithFreeTierFallback(ai, {
          primaryModel: geminiModel,
          groundedPrompt: `Encontre URLs oficiais (Instagram, Facebook, LinkedIn e Site oficial) de "${name}" em "${city}"${
            website ? ` (site atual: ${website})` : ''
          }. Responda de forma ultracurta, apenas listando:
INSTAGRAM: <url ou vazio>
FACEBOOK: <url ou vazio>
LINKEDIN: <url ou vazio>
SITE: <url ou vazio>`,
          tryGrounding: true,
          // Never fabricate social media URLs without real web search grounding
          allowUngroundedFallback: false,
        });

        const rawText = searchResponse.text || '';
        const textUrls = extractUrlsFromText(rawText);
        const groundingUrls = collectGroundingUrls(searchResponse).map((g) => g.uri);
        const allUrls = Array.from(new Set([...textUrls, ...groundingUrls]));

        const socialLinks: SocialLinks = {};
        let websiteFound: string | null = null;

        for (const u of allUrls) {
          const lower = u.toLowerCase();
          if (!socialLinks.instagram && lower.includes('instagram.com/') && !lower.includes('/p/') && !lower.includes('/reel/')) {
            socialLinks.instagram = u;
          } else if (!socialLinks.facebook && (lower.includes('facebook.com/') || lower.includes('fb.com/'))) {
            socialLinks.facebook = u;
          } else if (!socialLinks.linkedin && lower.includes('linkedin.com/')) {
            socialLinks.linkedin = u;
          } else if (
            !websiteFound &&
            !website &&
            !lower.includes('instagram.com') &&
            !lower.includes('facebook.com') &&
            !lower.includes('linkedin.com') &&
            !lower.includes('google.com') &&
            !lower.includes('vertexaisearch.cloud.google.com') &&
            !lower.includes('cnpj.') &&
            !lower.includes('econodata.') &&
            !lower.includes('casadosdados.') &&
            !lower.includes('reclameaqui.')
          ) {
            const siteMatch = rawText.match(/SITE:\s*(https?:\/\/[^\s]+)/i);
            if (siteMatch) {
              const candidateSite = sanitizeHttpUrl(siteMatch[1].replace(/[.,;:!?]+$/, ''));
              if (candidateSite && candidateSite === u) {
                websiteFound = candidateSite;
              }
            }
          }
        }

        const foundCount =
          [socialLinks.instagram, socialLinks.facebook, socialLinks.linkedin].filter(Boolean).length +
          (websiteFound ? 1 : 0);

        const socialStatus = evaluateSocialStatus(socialLinks);

        if (leadId && foundCount > 0) {
          const wsId = current.workspaceId || DEFAULT_WORKSPACE_ID;
          const state = await storage.readState(wsId);
          state.leads = state.leads.map((l) => {
            if (l.id !== leadId) return l;
            const mergedSocial = { ...l.socialLinks, ...socialLinks };
            const nextSocialStatus = evaluateSocialStatus(mergedSocial);
            const nextWebsite = l.website || websiteFound;
            const nextWebsiteStatus = nextWebsite ? 'proprio' : l.websiteStatus;
            return {
              ...l,
              website: nextWebsite,
              websiteStatus: nextWebsiteStatus,
              socialLinks: mergedSocial,
              socialStatus: nextSocialStatus,
              recommendedServices: recommendServices({
                websiteStatus: nextWebsiteStatus,
                socialStatus: nextSocialStatus,
                gmnFreshness: l.gmnFreshness,
                rating: l.rating,
                reviewCount: l.reviewCount,
              }),
            };
          });
          state.updatedAt = Date.now();
          await storage.writeState(state, wsId);
        }

        res.json({
          socialLinks,
          websiteFound,
          socialStatus,
          foundCount,
          message:
            foundCount > 0
              ? `Auditoria concluída: ${foundCount} link(s) público(s) localizado(s).`
              : 'Auditoria concluída, mas não encontramos perfis públicos confirmados para este nome. Você pode inserir os links manualmente abaixo.',
        });
      } catch (err) {
        if (isGeminiQuotaError(err)) {
          res.status(429).json({
            quotaExceeded: true,
            error:
              'A busca automática na web (Google Search Grounding) exige faturamento ativo na API Gemini (o Tier 1 inclui 5.000 buscas grátis/mês). Enquanto estiver no plano gratuito sem cartão, você pode colar os links das redes manualmente abaixo.',
          });
          return;
        }
        res.status(500).json({
          error:
            err instanceof Error
              ? `Erro na auditoria de redes: ${err.message}`
              : 'Erro ao auditar redes sociais.',
        });
      }
    }),
  );

  // =========================================================================
  // CURATED NICHE ARGUMENTS / FAQ RESEARCH (Single-pass + 30m cache + Free-tier fallback)
  // =========================================================================
  app.post(
    '/api/arguments/research',
    asyncHandler(async (req, res) => {
      const current = await requirePermission(req, res, 'pesquisarArgumentosIa');
      if (!current) return;
      const { niche, topics } = (req.body || {}) as { niche?: string; topics?: string };
      const cleanNiche = (niche || '').trim();
      const cleanTopics = (topics || '').trim();

      if (!cleanNiche || !cleanTopics) {
        res.status(400).json({
          error: 'Defina o nicho e os assuntos/objeções desejados antes de pesquisar.',
        });
        return;
      }

      const cacheKey = `${cleanNiche.toLowerCase()}::${cleanTopics.toLowerCase()}`;
      const cached = researchCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        res.json({
          candidates: cached.candidates,
          cached: true,
          usedGrounding: cached.usedGrounding,
          searchProvider: cached.searchProvider,
          aiCurated: cached.aiCurated,
        });
        return;
      }

      const ai = getGenAiClient(options.genAiClient);
      if (!ai) {
        res.status(503).json({
          error: 'Chave da API Gemini não configurada no servidor (variável de ambiente GEMINI_API_KEY).',
        });
        return;
      }

      try {
        // 1. Try Gemini native Google Search Grounding first (active on Tier 1 / paid keys)
        let candidates: ArgumentCandidate[] = [];
        let searchProvider = 'gemini_grounding';
        let modelUsed = geminiModel;
        let aiCurated = true;

        if (Date.now() >= groundingBlockedUntil) {
          try {
            const groundedPrompt = `Pesquise matérias e estudos reais publicados no Brasil (ex: Sebrae, Think with Google, IBGE, portais jurídicos/de negócios) para embasar argumentos comerciais de vendas B2B.
Nicho: ${cleanNiche}
Assuntos / Objeções: ${cleanTopics}

Retorne exatamente 3 a 4 argumentos curtos baseados nas matérias encontradas (sem introdução ou conclusão, usando "---ITEM---" entre eles):
---ITEM---
HEAD: título curto e direto do argumento
RESUMO: 2 a 3 frases objetivas com o dado/estudo real da matéria, pronto para usar em conversa comercial`;

            const grounded = await generateWithFreeTierFallback(ai, {
              primaryModel: geminiModel,
              groundedPrompt,
              tryGrounding: true,
              allowUngroundedFallback: false,
              timeoutMs: 10_000,
            });
            modelUsed = grounded.modelUsed;

            const groundingSources = collectGroundingUrls(grounded.response);
            if (groundingSources.length > 0) {
              const rawText = grounded.response.text || '';
              const blocks = rawText
                .split(/---ITEM---/i)
                .map((b) => b.trim())
                .filter((b) => b.length > 15);

              blocks.forEach((block, idx) => {
                const headMatch = block.match(/HEAD:\s*(.+)/i);
                const resumoMatch = block.match(/RESUMO:\s*([\s\S]*?)(?=\nLINK:|$)/i);
                const head = (headMatch?.[1] || '').trim().replace(/^["*]+|["*]+$/g, '');
                const summary = (resumoMatch?.[1] || '').trim().replace(/\s+/g, ' ');
                const verifiedSource = groundingSources[idx]?.uri;

                if (head && summary && verifiedSource) {
                  candidates.push({
                    id: `cand-${Date.now()}-${idx}`,
                    niche: cleanNiche,
                    topic: cleanTopics,
                    head,
                    summary,
                    sourceLink: verifiedSource,
                  });
                }
              });
            }
          } catch (groundingErr) {
            if (isGeminiQuotaError(groundingErr)) {
              groundingBlockedUntil = Date.now() + GROUNDING_COOLDOWN_MS;
            }
            if (!isGeminiRetryableError(groundingErr)) {
              throw groundingErr;
            }
            // Grounding unavailable on Gemini Free Tier (429/timeout) -> proceed to real web article search
          }
        }

        // 2. Real Web Article Search (Serper / Tavily / Free Google News RSS pt-BR) + Gemini Free-Tier curation
        if (candidates.length === 0) {
          const searchFn = options.searchArticles ?? searchRealBrazilianArticles;
          const webResult = await searchFn(cleanNiche, cleanTopics);
          searchProvider = webResult.provider;

          if (webResult.articles.length === 0) {
            res.status(422).json({
              error:
                'Não encontramos matérias reais publicadas para esses termos exatos. Tente termos um pouco mais curtos e diretos (ex.: "marketing jurídico", "avaliações Google", "site próprio").',
            });
            return;
          }

          const articlesCatalog = webResult.articles
            .map((a, i) => {
              const parts = [`[${i + 1}] Título: "${a.title}"`, `Veículo: ${a.source}`];
              if (a.publishedAt) parts.push(`Data: ${a.publishedAt}`);
              if (a.snippet) parts.push(`Trecho: ${a.snippet}`);
              return parts.join(' | ');
            })
            .join('\n');

          const curationPrompt = `Você é um curador de argumentos comerciais B2B no Brasil.
Nicho alvo: ${cleanNiche}
Assuntos / Objeções do vendedor: ${cleanTopics}

Abaixo estão MATÉRIAS REAIS recém-buscadas na web. Escolha EXATAMENTE 3 a 4 matérias dessa lista que sejam realmente úteis e pertinentes para embasar uma conversa comercial sobre esse nicho/assunto (descarte notícias irrelevantes ou fora de contexto).

REGRAS OBRIGATÓRIAS:
- Use APENAS matérias da lista abaixo, indicando o número exato em INDEX.
- NÃO invente estatísticas, porcentagens ou fatos que não estejam implícitos no título/trecho da matéria escolhida.
- Cite o nome do veículo real (ex.: "Conforme matéria publicada em ...") no resumo para dar credibilidade.

LISTA DE MATÉRIAS REAIS:
${articlesCatalog}

Retorne APENAS no formato abaixo (usando "---ITEM---" entre cada item):
---ITEM---
INDEX: número da matéria escolhida (apenas o dígito, ex: 1)
HEAD: título curto e direto do argumento comercial baseado nessa matéria
RESUMO: 2 a 3 frases objetivas conectando o tema real da matéria ao argumento de venda`;

          try {
            // Prefer fast Flash models first for curation so Vercel serverless responds in ~2-4s
            const fastCurationModels = Array.from(
              new Set([...GEMINI_FREE_FALLBACK_MODELS, geminiModel]),
            );
            const curated = await generateWithFreeTierFallback(ai, {
              primaryModel: fastCurationModels[0],
              candidateModels: fastCurationModels,
              groundedPrompt: curationPrompt,
              tryGrounding: false,
              allowUngroundedFallback: true,
              timeoutMs: 12_000,
            });
            modelUsed = curated.modelUsed;

            const rawText = curated.response.text || '';
            const blocks = rawText
              .split(/---ITEM---/i)
              .map((b) => b.trim())
              .filter((b) => b.length > 15);

            const usedIndexes = new Set<number>();
            blocks.forEach((block, idx) => {
              const indexMatch = block.match(/INDEX:\s*\[?(\d+)\]?/i);
              const headMatch = block.match(/HEAD:\s*(.+)/i);
              const resumoMatch = block.match(/RESUMO:\s*([\s\S]*?)(?=\n(?:INDEX|HEAD|LINK):|$)/i);

              const articleNum = indexMatch ? Number(indexMatch[1]) : NaN;
              const article =
                Number.isInteger(articleNum) &&
                articleNum >= 1 &&
                articleNum <= webResult.articles.length
                  ? webResult.articles[articleNum - 1]
                  : null;

              const head = (headMatch?.[1] || '').trim().replace(/^["*]+|["*]+$/g, '');
              const summary = (resumoMatch?.[1] || '').trim().replace(/\s+/g, ' ');

              if (article && !usedIndexes.has(articleNum) && head && summary) {
                usedIndexes.add(articleNum);
                candidates.push({
                  id: `cand-${Date.now()}-${idx}`,
                  niche: cleanNiche,
                  topic: cleanTopics,
                  head,
                  summary,
                  // Always attach the REAL verified URL directly from the search result
                  sourceLink: article.url,
                });
              }
            });
          } catch (curationErr) {
            if (!isGeminiRetryableError(curationErr)) {
              throw curationErr;
            }
            // If Gemini is temporarily busy/429/timed out, fall through to direct real-article fallback below
          }

          // Ultimate resilience fallback: never discard real verified articles if Gemini curation failed
          if (candidates.length === 0) {
            aiCurated = false;
            modelUsed = 'direct-web-fallback';
            candidates = webResult.articles.slice(0, 3).map((article, idx) => ({
              id: `cand-${Date.now()}-${idx}`,
              niche: cleanNiche,
              topic: cleanTopics,
              head: article.title,
              summary: article.snippet
                ? `Conforme matéria publicada em ${article.source}: ${article.snippet}`
                : `Matéria real publicada em ${article.source} sobre ${cleanNiche}. Abra a fonte original para conferir os dados completos e adaptar o resumo comercial antes de aprovar.`,
              sourceLink: article.url,
            }));
          }
        }

        if (candidates.length === 0) {
          res.status(422).json({
            error:
              'Encontramos resultados na web, mas nenhum suficientemente relevante para estes termos. Tente termos mais objetivos (ex.: "marketing jurídico", "avaliações Google Meu Negócio").',
          });
          return;
        }

        researchCache.set(cacheKey, {
          expiresAt: Date.now() + 1000 * 60 * 30,
          candidates,
          usedGrounding: true,
          searchProvider,
          aiCurated,
        });

        res.json({
          candidates,
          cached: false,
          usedGrounding: true,
          searchProvider,
          modelUsed,
          aiCurated,
        });
      } catch (err) {
        if (isGeminiQuotaError(err)) {
          res.status(429).json({
            quotaExceeded: true,
            error:
              'Limite temporário de requisições da sua chave Gemini API atingido. Aguarde cerca de 1 minuto e tente novamente, ou verifique sua cota em aistudio.google.com/rate-limit.',
          });
          return;
        }
        res.status(500).json({
          error:
            err instanceof Error
              ? `Erro na pesquisa de argumentos: ${err.message}`
              : 'Falha ao pesquisar argumentos para o nicho.',
        });
      }
    }),
  );

  // =========================================================================
  // TOKEN-ECONOMICAL WHATSAPP MESSAGE SUGGESTION
  // =========================================================================
  app.post(
    '/api/leads/suggest-message',
    asyncHandler(async (req, res) => {
      const current = await requireAuth(req, res);
      if (!current) return;
      const { lead, tone = 'consultivo' } = (req.body || {}) as {
        lead?: Lead;
        tone?: 'consultivo' | 'direto' | 'gmn';
      };

      if (!lead) {
        res.status(400).json({ error: 'Dados do lead são obrigatórios.' });
        return;
      }

      const fallbackMessage = buildSuggestedWhatsAppMessage(lead, tone);
      const ai = getGenAiClient(options.genAiClient);
      if (!ai) {
        res.json({ message: fallbackMessage, aiGenerated: false });
        return;
      }

      try {
        const { response } = await generateWithFreeTierFallback(ai, {
          primaryModel: geminiModel,
          groundedPrompt: `Escreva 1 mensagem curta de WhatsApp B2B (máx 4 linhas, tom ${tone}, sem hashtags, pt-BR) para:
Empresa: ${lead.name} | Nicho: ${lead.niche} | Cidade: ${lead.city}
Site: ${lead.websiteStatus} | Redes: ${lead.socialStatus} | GMN: ${lead.gmnLastUpdateLabel}
Serviços: ${lead.recommendedServices.slice(0, 3).join(', ')}
Retorne somente o texto final.`,
          tryGrounding: false,
          allowUngroundedFallback: true,
        });

        const generated = (response.text || '').trim();
        res.json({
          message: generated || fallbackMessage,
          aiGenerated: Boolean(generated),
        });
      } catch {
        res.json({ message: fallbackMessage, aiGenerated: false });
      }
    }),
  );

  // Unmatched API routes return clean JSON 404
  app.all('/api/*', (_req, res) => {
    res.status(404).json({ error: 'Rota de API não encontrada.' });
  });

  // Global Express JSON error handler (recommended for Vercel serverless functions)
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (res.headersSent) return;

    const statusErr = err as { status?: number; statusCode?: number; type?: string; message?: string };
    if (statusErr?.type === 'entity.too.large' || statusErr?.status === 413) {
      res.status(413).json({
        error: 'Payload muito grande para o limite do servidor (máximo 4 MB).',
      });
      return;
    }
    if (err instanceof SyntaxError && statusErr?.status === 400) {
      res.status(400).json({ error: 'JSON inválido no corpo da requisição.' });
      return;
    }

    const status =
      typeof statusErr?.status === 'number' && statusErr.status >= 400 && statusErr.status < 600
        ? statusErr.status
        : 500;
    const message =
      err instanceof Error && err.message
        ? err.message
        : 'Erro interno inesperado no servidor da API.';
    res.status(status).json({ error: message });
  });

  return app;
}
