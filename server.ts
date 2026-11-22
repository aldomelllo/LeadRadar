import 'dotenv/config';
import crypto from 'node:crypto';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import type {
  ArgumentCandidate,
  Lead,
  LeadList,
  RawGooglePlace,
  SocialLinks,
  UserPermissions,
  UserProfilePublic,
} from './src/types/lead.ts';
import {
  analyzePlaceForLead,
  buildSuggestedWhatsAppMessage,
  evaluateSocialStatus,
  recommendServices,
  sanitizeHttpUrl,
} from './src/utils/leadAudit.ts';
import { INITIAL_LEADS, INITIAL_LISTS } from './src/data/presetLists.ts';
import {
  CRM_STATE_VERSION,
  INITIAL_ARGUMENTS,
  deleteListFromState,
  normalizePersistedState,
  type CrmPersistedState,
} from './src/utils/crmState.ts';
import {
  isAdminRole,
  normalizePermissions,
  normalizeUsername,
  validateStrongPassword,
  validateUsername,
} from './src/utils/authUtils.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = path.resolve(__dirname, '.data');
const STATE_FILE = path.join(DATA_DIR, 'crm_state.json');
const USERS_FILE = path.join(DATA_DIR, 'users.json');

// Session signing key: read from process.env with an in-memory random fallback
const SESSION_SECRET = process.env.AUTH_SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days
const revokedTokens = new Set<string>();

interface StoredUser {
  id: string;
  name: string;
  username: string;
  role: string;
  permissions?: UserPermissions;
  salt: string;
  passwordHash: string;
  createdAt: string;
}

// 30-minute in-memory cache for guided FAQ research to conserve tokens
const researchCache = new Map<string, { expiresAt: number; candidates: ArgumentCandidate[] }>();

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function ensureState(): CrmPersistedState {
  ensureDataDir();
  if (!fs.existsSync(STATE_FILE)) {
    const initial: CrmPersistedState = normalizePersistedState(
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
    fs.writeFileSync(STATE_FILE, JSON.stringify(initial, null, 2), 'utf-8');
    return initial;
  }
  try {
    const raw = fs.readFileSync(STATE_FILE, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<CrmPersistedState>;
    return normalizePersistedState(parsed, INITIAL_LISTS, INITIAL_LEADS);
  } catch {
    return normalizePersistedState({ updatedAt: 0 }, INITIAL_LISTS, INITIAL_LEADS);
  }
}

function saveState(state: CrmPersistedState): void {
  ensureDataDir();
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), 'utf-8');
}

function readUsers(): StoredUser[] {
  ensureDataDir();
  if (!fs.existsSync(USERS_FILE)) return [];
  try {
    const raw = fs.readFileSync(USERS_FILE, 'utf-8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as StoredUser[]) : [];
  } catch {
    return [];
  }
}

function writeUsers(users: StoredUser[]): void {
  ensureDataDir();
  fs.writeFileSync(USERS_FILE, JSON.stringify(users, null, 2), 'utf-8');
}

function toPublicUser(u: StoredUser): UserProfilePublic {
  return {
    id: u.id,
    name: u.name,
    username: u.username,
    role: u.role,
    permissions: normalizePermissions(u.permissions, u.role),
    createdAt: u.createdAt,
  };
}

function hashPassword(password: string, salt?: string): { salt: string; passwordHash: string } {
  const actualSalt = salt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, actualSalt, 64).toString('hex');
  return { salt: actualSalt, passwordHash: derived };
}

function verifyPassword(password: string, salt: string, expectedHash: string): boolean {
  const actual = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHash, 'hex');
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

function signSessionToken(user: StoredUser): string {
  const payload = Buffer.from(
    JSON.stringify({
      uid: user.id,
      username: user.username,
      exp: Date.now() + SESSION_TTL_MS,
      nonce: crypto.randomBytes(8).toString('hex'),
    }),
    'utf-8',
  ).toString('base64url');

  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifySessionToken(token: string | undefined): StoredUser | null {
  if (!token || revokedTokens.has(token)) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payloadB64)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf-8')) as {
      uid?: string;
      exp?: number;
    };
    if (!parsed.uid || !parsed.exp || Date.now() > parsed.exp) return null;
    const users = readUsers();
    return users.find((u) => u.id === parsed.uid) || null;
  } catch {
    return null;
  }
}

function extractBearerToken(req: express.Request): string | undefined {
  const auth = req.headers.authorization;
  if (!auth || !auth.startsWith('Bearer ')) return undefined;
  return auth.slice(7).trim();
}

function requireAuth(req: express.Request, res: express.Response): StoredUser | null {
  const current = verifySessionToken(extractBearerToken(req));
  if (!current) {
    res.status(401).json({ error: 'Sessão não autenticada. Faça login para continuar.' });
    return null;
  }
  return current;
}

function requirePermission(
  req: express.Request,
  res: express.Response,
  permKey: keyof UserPermissions,
): StoredUser | null {
  const current = requireAuth(req, res);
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

function getMapsApiKey(): string {
  return process.env.GOOGLE_MAPS_API_KEY || process.env.VITE_GOOGLE_MAPS_API_KEY || '';
}

function getGenAiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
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

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '10mb' }));

  // Runtime config endpoint (requires authentication; never exposes Gemini key)
  app.get('/api/config', (req, res) => {
    const current = requireAuth(req, res);
    if (!current) return;
    const mapsKey = getMapsApiKey();
    res.json({
      hasMapsKey: Boolean(mapsKey),
      mapsApiKey: mapsKey || null,
      hasGeminiKey: Boolean(process.env.GEMINI_API_KEY),
    });
  });

  // =========================================================================
  // AUTH & PROFILES (scrypt password hashing + HMAC-SHA256 Bearer sessions)
  // =========================================================================
  app.get('/api/auth/status', (req, res) => {
    const users = readUsers();
    const token = extractBearerToken(req);
    const current = verifySessionToken(token);
    res.json({
      hasProfiles: users.length > 0,
      profileCount: users.length,
      currentUser: current ? toPublicUser(current) : null,
    });
  });

  app.post('/api/auth/register', (req, res) => {
    const { name, username, password, role, permissions } = req.body as {
      name?: string;
      username?: string;
      password?: string;
      role?: string;
      permissions?: Partial<UserPermissions>;
    };

    const users = readUsers();
    const isFirstRunSetup = users.length === 0;

    // Once the first Admin exists, only an authenticated Administrator can create new profiles
    if (!isFirstRunSetup) {
      const actor = requireAuth(req, res);
      if (!actor) return;
      if (!isAdminRole(actor.role)) {
        res.status(403).json({
          error: 'Apenas o Administrador pode cadastrar novos perfis de usuário.',
        });
        return;
      }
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
      salt,
      passwordHash,
      createdAt: new Date().toISOString(),
    };

    users.push(newUser);
    writeUsers(users);

    const token = isFirstRunSetup ? signSessionToken(newUser) : undefined;
    res.status(201).json({
      ...(token ? { token } : {}),
      user: toPublicUser(newUser),
      profileCount: users.length,
    });
  });

  app.post('/api/auth/login', (req, res) => {
    const { username, password } = req.body as { username?: string; password?: string };
    const cleanUsername = normalizeUsername(username || '');
    if (!cleanUsername || !password) {
      res.status(400).json({ error: 'Informe usuário e senha para entrar.' });
      return;
    }

    const users = readUsers();
    const user = users.find((u) => u.username === cleanUsername);
    if (!user || !verifyPassword(password, user.salt, user.passwordHash)) {
      res.status(401).json({ error: 'Usuário ou senha inválidos.' });
      return;
    }

    const token = signSessionToken(user);
    res.json({
      token,
      user: toPublicUser(user),
    });
  });

  app.post('/api/auth/logout', (req, res) => {
    const token = extractBearerToken(req);
    if (token) {
      revokedTokens.add(token);
    }
    res.json({ ok: true });
  });

  app.get('/api/auth/profiles', (req, res) => {
    const current = requireAuth(req, res);
    if (!current) return;
    if (!isAdminRole(current.role)) {
      res.status(403).json({ error: 'Apenas o Administrador pode listar todos os perfis da equipe.' });
      return;
    }
    const users = readUsers();
    res.json({ profiles: users.map(toPublicUser) });
  });

  app.patch('/api/auth/profiles/:profileId/permissions', (req, res) => {
    const current = requireAuth(req, res);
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

    const { role, permissions } = req.body as {
      role?: string;
      permissions?: Partial<UserPermissions>;
    };

    const users = readUsers();
    const target = users.find((u) => u.id === profileId);
    if (!target) {
      res.status(404).json({ error: 'Perfil não encontrado.' });
      return;
    }

    const nextRole = role ? (isAdminRole(role) ? 'Administrador' : 'Vendedor') : target.role;
    const nextPermissions = normalizePermissions(permissions ?? target.permissions, nextRole);

    const updatedUsers = users.map((u) =>
      u.id === profileId ? { ...u, role: nextRole, permissions: nextPermissions } : u,
    );
    writeUsers(updatedUsers);

    const updatedTarget = updatedUsers.find((u) => u.id === profileId)!;
    res.json({
      ok: true,
      user: toPublicUser(updatedTarget),
      profiles: updatedUsers.map(toPublicUser),
    });
  });

  app.post('/api/auth/change-password', (req, res) => {
    const current = requireAuth(req, res);
    if (!current) return;

    const { currentPassword, newPassword } = req.body as {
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

    const users = readUsers();
    const { salt, passwordHash } = hashPassword(newPassword || '');
    const updated = users.map((u) =>
      u.id === current.id ? { ...u, salt, passwordHash } : u,
    );
    writeUsers(updated);
    res.json({ ok: true });
  });

  app.delete('/api/auth/profiles/:profileId', (req, res) => {
    const current = requireAuth(req, res);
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
    const users = readUsers();
    const nextUsers = users.filter((u) => u.id !== profileId);
    writeUsers(nextUsers);
    res.json({ ok: true, profiles: nextUsers.map(toPublicUser) });
  });

  // =========================================================================
  // CRM STATE PERSISTENCE (Authenticated)
  // =========================================================================
  app.get('/api/state', (req, res) => {
    const current = requireAuth(req, res);
    if (!current) return;
    const state = ensureState();
    res.json(state);
  });

  app.put('/api/state', (req, res) => {
    const current = requireAuth(req, res);
    if (!current) return;
    const body = req.body as Partial<CrmPersistedState>;
    if (!Array.isArray(body.lists) || !Array.isArray(body.leads)) {
      res.status(400).json({ error: 'Payload inválido para persistência do CRM.' });
      return;
    }
    const saved = ensureState();
    const nextState: CrmPersistedState = normalizePersistedState(
      {
        lists: body.lists,
        leads: body.leads,
        argumentsDb: Array.isArray(body.argumentsDb) ? body.argumentsDb : saved.argumentsDb,
        updatedAt:
          typeof body.updatedAt === 'number' && body.updatedAt > 0 ? body.updatedAt : Date.now(),
        version: CRM_STATE_VERSION,
      },
      INITIAL_LISTS,
      INITIAL_LEADS,
    );
    saveState(nextState);
    res.json({ ok: true, updatedAt: nextState.updatedAt });
  });

  app.delete('/api/lists/:listId', (req, res) => {
    const current = requirePermission(req, res, 'excluirListas');
    if (!current) return;
    const { listId } = req.params;
    const removeContactedLeads = req.query.removeContacted === 'true';
    const saved = ensureState();
    const result = deleteListFromState(saved, listId, { removeContactedLeads });
    saveState(result.nextState);
    res.json({
      ok: true,
      updatedAt: result.nextState.updatedAt,
      removedLeadsCount: result.removedLeadsCount,
      preservedCrmLeadsCount: result.preservedCrmLeadsCount,
    });
  });

  // =========================================================================
  // GOOGLE PLACES API (NEW) — PROSPECTING & PLACE DETAILS REFRESH
  // =========================================================================
  app.post('/api/places/prospect', async (req, res) => {
    const current = requirePermission(req, res, 'novaColeta');
    if (!current) return;
    const { niche, segment, city, pageSize = 15, onlyWithoutSite = false } = req.body as {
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
        error: 'Chave da API do Google Maps não encontrada no servidor.',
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
          'X-Goog-Maps-Solution-ID': 'gmp_mcp_codeassist_v1_aistudio',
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

      const state = ensureState();
      const existingIds = new Set(state.leads.map((l) => l.id));
      const newUniqueLeads = analyzedLeads.filter((l) => !existingIds.has(l.id));
      const skippedCount = analyzedLeads.length - newUniqueLeads.length;

      state.lists = [newList, ...state.lists];
      state.leads = [...newUniqueLeads, ...state.leads];
      state.updatedAt = Date.now();
      saveState(state);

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
  });

  // Refresh a single lead directly from Google Place Details (New) for accurate photos/hours/status
  app.post('/api/places/refresh-lead', async (req, res) => {
    const current = requireAuth(req, res);
    if (!current) return;
    const { placeId, niche, city, listId } = req.body as {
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
      res.status(503).json({ error: 'Chave da API do Google Maps não configurada no servidor.' });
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
            'X-Goog-Maps-Solution-ID': 'gmp_mcp_codeassist_v1_aistudio',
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
  });

  // =========================================================================
  // TOKEN-ECONOMICAL SINGLE-PASS SOCIAL AUDIT (Gemini + Google Search Grounding)
  // =========================================================================
  app.post('/api/leads/enrich-social', async (req, res) => {
    const current = requireAuth(req, res);
    if (!current) return;
    const { leadId, name, city, website } = req.body as {
      leadId?: string;
      name?: string;
      city?: string;
      website?: string | null;
    };

    if (!name || !city) {
      res.status(400).json({ error: 'Nome e cidade da empresa são obrigatórios para auditar redes.' });
      return;
    }

    const ai = getGenAiClient();
    if (!ai) {
      res.status(503).json({
        error: 'Chave da API Gemini não configurada no servidor (Settings > Secrets).',
      });
      return;
    }

    try {
      // Single economical call: gemini-4-hydrogen + LOW thinking + Google Search grounding
      const searchResponse = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Encontre URLs oficiais (Instagram, Facebook, LinkedIn e Site oficial) de "${name}" em "${city}"${
          website ? ` (site atual: ${website})` : ''
        }. Responda de forma ultracurta, apenas listando:
INSTAGRAM: <url ou vazio>
FACEBOOK: <url ou vazio>
LINKEDIN: <url ou vazio>
SITE: <url ou vazio>`,
        config: {
          tools: [{ googleSearch: {} }],
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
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
          // Only pick a site explicitly labeled after SITE: in model output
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
        const state = ensureState();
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
        saveState(state);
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
      res.status(500).json({
        error:
          err instanceof Error
            ? `Erro na auditoria de redes: ${err.message}`
            : 'Erro ao auditar redes sociais.',
      });
    }
  });

  // =========================================================================
  // CURATED NICHE ARGUMENTS / FAQ RESEARCH (Single-pass + 30m cache)
  // =========================================================================
  app.post('/api/arguments/research', async (req, res) => {
    const current = requirePermission(req, res, 'pesquisarArgumentosIa');
    if (!current) return;
    const { niche, topics } = req.body as { niche?: string; topics?: string };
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
      res.json({ candidates: cached.candidates, cached: true });
      return;
    }

    const ai = getGenAiClient();
    if (!ai) {
      res.status(503).json({
        error: 'Chave da API Gemini não configurada no servidor (Settings > Secrets).',
      });
      return;
    }

    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Pesquise dados reais e fontes confiáveis no Brasil (ex: Sebrae, Google, IBGE, associações do setor) para embasar argumentos comerciais de vendas B2B.
Nicho: ${cleanNiche}
Assuntos / Objeções: ${cleanTopics}

Retorne exatamente 3 a 4 argumentos curtos no formato abaixo (sem introdução ou conclusão, usando "---ITEM---" entre eles):
---ITEM---
HEAD: título curto e direto do argumento
RESUMO: 2 a 3 frases objetivas com o dado/estudo pronto para usar em conversa comercial
LINK: URL real da fonte pesquisada (https://...)`,
        config: {
          tools: [{ googleSearch: {} }],
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });

      const rawText = response.text || '';
      const groundingSources = collectGroundingUrls(response);
      const blocks = rawText
        .split(/---ITEM---/i)
        .map((b) => b.trim())
        .filter((b) => b.length > 15);

      const candidates: ArgumentCandidate[] = [];
      blocks.forEach((block, idx) => {
        const headMatch = block.match(/HEAD:\s*(.+)/i);
        const resumoMatch = block.match(/RESUMO:\s*([\s\S]*?)(?=\nLINK:|$)/i);
        const linkMatch = block.match(/LINK:\s*(https?:\/\/[^\s]+)/i);

        const head = (headMatch?.[1] || '').trim().replace(/^["*]+|["*]+$/g, '');
        const summary = (resumoMatch?.[1] || '').trim().replace(/\s+/g, ' ');
        const parsedLink = sanitizeHttpUrl(linkMatch?.[1]?.replace(/[.,;:!?]+$/, ''));
        const fallbackGrounding = groundingSources[idx]?.uri || groundingSources[0]?.uri || '';

        if (head && summary) {
          candidates.push({
            id: `cand-${Date.now()}-${idx}`,
            niche: cleanNiche,
            topic: cleanTopics,
            head,
            summary,
            sourceLink: parsedLink || fallbackGrounding,
          });
        }
      });

      if (candidates.length === 0) {
        res.status(422).json({
          error:
            'A pesquisa não retornou argumentos estruturados para estes termos. Tente assuntos mais específicos.',
        });
        return;
      }

      researchCache.set(cacheKey, {
        expiresAt: Date.now() + 1000 * 60 * 30,
        candidates,
      });

      res.json({ candidates, cached: false });
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error
            ? `Erro na pesquisa de argumentos: ${err.message}`
            : 'Falha ao pesquisar argumentos para o nicho.',
      });
    }
  });

  // =========================================================================
  // TOKEN-ECONOMICAL WHATSAPP MESSAGE SUGGESTION
  // =========================================================================
  app.post('/api/leads/suggest-message', async (req, res) => {
    const current = requireAuth(req, res);
    if (!current) return;
    const { lead, tone = 'consultivo' } = req.body as {
      lead?: Lead;
      tone?: 'consultivo' | 'direto' | 'gmn';
    };

    if (!lead) {
      res.status(400).json({ error: 'Dados do lead são obrigatórios.' });
      return;
    }

    const fallbackMessage = buildSuggestedWhatsAppMessage(lead, tone);
    const ai = getGenAiClient();
    if (!ai) {
      res.json({ message: fallbackMessage, aiGenerated: false });
      return;
    }

    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Escreva 1 mensagem curta de WhatsApp B2B (máx 4 linhas, tom ${tone}, sem hashtags, pt-BR) para:
Empresa: ${lead.name} | Nicho: ${lead.niche} | Cidade: ${lead.city}
Site: ${lead.websiteStatus} | Redes: ${lead.socialStatus} | GMN: ${lead.gmnLastUpdateLabel}
Serviços: ${lead.recommendedServices.slice(0, 3).join(', ')}
Retorne somente o texto final.`,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });

      const generated = (response.text || '').trim();
      res.json({
        message: generated || fallbackMessage,
        aiGenerated: Boolean(generated),
      });
    } catch {
      res.json({ message: fallbackMessage, aiGenerated: false });
    }
  });

  // Vite dev middleware or static production serving
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`LeadRadar GMN rodando em http://localhost:${PORT}`);
  });
}

startServer();
