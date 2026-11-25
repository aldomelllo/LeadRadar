import type {
  ArgumentEntry,
  ContactLog,
  FunnelStage,
  Lead,
  LeadList,
  ServiceDeliveryModel,
  SocialLinks,
} from '../types/lead.js';
import {
  classifyWebsite,
  evaluateSocialStatus,
  normalizeBrazilianPhoneToWhatsApp,
  recommendServices,
  sanitizeHttpUrl,
} from './leadAudit.js';

export interface CrmPersistedState {
  lists: LeadList[];
  leads: Lead[];
  argumentsDb: ArgumentEntry[];
  updatedAt: number;
  version: number;
}

export const CRM_STATE_VERSION = 2;
export const CRM_STORAGE_KEY = 'leadradar_gmn_crm_state_v1';
export const DEFAULT_WORKSPACE_ID = 'ws-principal';

export function getWorkspaceStorageKey(workspaceId?: string | null): string {
  const clean = (workspaceId || DEFAULT_WORKSPACE_ID).trim() || DEFAULT_WORKSPACE_ID;
  return `leadradar_gmn_crm_state_v2::${clean}`;
}

export const INITIAL_ARGUMENTS: ArgumentEntry[] = [
  {
    id: 'arg-estetica-site',
    niche: 'Estética',
    topic: 'Site institucional e autoridade',
    head: 'A importância de ter um site próprio na estética',
    summary:
      'Segundo pesquisas do Sebrae sobre digitalização de pequenos negócios, clientes pesquisam procedimentos e credibilidade no Google antes de chamar no WhatsApp. Um site institucional próprio aumenta a confiança, aparece nas buscas locais e evita depender apenas do alcance orgânico do Instagram.',
    sourceLink: 'https://sebrae.com.br/sites/PortalSebrae',
    createdAt: '2026-11-18T12:00:00.000Z',
    updatedAt: '2026-11-18T12:00:00.000Z',
    source: 'manual',
  },
  {
    id: 'arg-odonto-gmn',
    niche: 'Clínicas Odontológicas',
    topic: 'Google Meu Negócio e buscas locais',
    head: 'Pacientes decidem no mapa antes de ligar para a clínica',
    summary:
      'De acordo com dados do Think with Google, buscas com intenção local ("perto de mim") convertem rapidamente em ligações e rotas quando a ficha possui fotos reais, horários corretos e avaliações respondidas.',
    sourceLink: 'https://www.thinkwithgoogle.com/intl/pt-br/',
    createdAt: '2026-11-18T12:05:00.000Z',
    updatedAt: '2026-11-18T12:05:00.000Z',
    source: 'manual',
  },
  {
    id: 'arg-geral-whatsapp',
    niche: 'Negócios Locais',
    topic: 'Presença digital completa',
    head: 'Por que apenas o Instagram não substitui o Google',
    summary:
      'No Instagram o cliente está em momento de entretenimento; no Google ele já está com intenção ativa de compra. Unir ficha GMN bem otimizada, site rápido e atendimento ágil no WhatsApp captura quem já decidiu contratar.',
    sourceLink: 'https://sebrae.com.br/sites/PortalSebrae/artigos',
    createdAt: '2026-11-18T12:10:00.000Z',
    updatedAt: '2026-11-18T12:10:00.000Z',
    source: 'manual',
  },
];

export function normalizeLead(raw: Lead): Lead {
  return {
    ...raw,
    contactPerson: raw.contactPerson ?? '',
    email: raw.email ?? '',
    lossReason: raw.lossReason ?? '',
    mandatoryObs: raw.mandatoryObs ?? '',
    businessStatus: raw.businessStatus ?? 'OPERATIONAL',
    serviceModel: raw.serviceModel ?? (raw.pureServiceAreaBusiness ? 'online_ou_domicilio' : 'fisico'),
    utcOffsetMinutes: typeof raw.utcOffsetMinutes === 'number' ? raw.utcOffsetMinutes : -180,
    socialLinks: raw.socialLinks || {},
    contactHistory: Array.isArray(raw.contactHistory) ? raw.contactHistory : [],
    followUps: Array.isArray(raw.followUps) ? raw.followUps : [],
    meets: Array.isArray(raw.meets) ? raw.meets : [],
    recommendedServices: Array.isArray(raw.recommendedServices) ? raw.recommendedServices : [],
  };
}

export function normalizePersistedState(
  raw: Partial<CrmPersistedState>,
  fallbackLists: LeadList[],
  fallbackLeads: Lead[],
): CrmPersistedState {
  const lists = Array.isArray(raw.lists) ? raw.lists : fallbackLists;
  const leads = Array.isArray(raw.leads) ? raw.leads.map(normalizeLead) : fallbackLeads.map(normalizeLead);
  const argumentsDb = Array.isArray(raw.argumentsDb) ? raw.argumentsDb : INITIAL_ARGUMENTS;

  return {
    lists,
    leads,
    argumentsDb,
    updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : 0,
    version: CRM_STATE_VERSION,
  };
}

export function createInitialPersistedState(
  lists: LeadList[],
  leads: Lead[],
  updatedAt = 0,
  argumentsDb: ArgumentEntry[] = INITIAL_ARGUMENTS,
): CrmPersistedState {
  return {
    lists,
    leads: leads.map(normalizeLead),
    argumentsDb,
    updatedAt,
    version: CRM_STATE_VERSION,
  };
}

/**
 * Determines whether a lead has been approached/contacted and belongs in the active CRM funnel.
 */
export function isLeadInCrmFunnel(lead: Lead): boolean {
  return (
    lead.stage !== 'novo' ||
    lead.contactCount > 0 ||
    lead.lastContactedAt !== null ||
    lead.contactHistory.length > 0 ||
    lead.meets.length > 0 ||
    lead.followUps.length > 0
  );
}

/**
 * Reconciles client localStorage state against server state using timestamps.
 * Prevents ephemeral server restarts (seed state with updatedAt === 0) from wiping user progress.
 */
export function reconcileCrmState(
  localState: CrmPersistedState | null,
  serverState: CrmPersistedState | null,
  fallback: CrmPersistedState,
): { state: CrmPersistedState; shouldSyncToServer: boolean; shouldSyncToLocal: boolean } {
  if (!localState && !serverState) {
    return { state: fallback, shouldSyncToServer: false, shouldSyncToLocal: false };
  }

  if (localState && !serverState) {
    return {
      state: localState,
      shouldSyncToServer: localState.updatedAt > 0,
      shouldSyncToLocal: false,
    };
  }

  if (!localState && serverState) {
    return {
      state: serverState,
      shouldSyncToServer: false,
      shouldSyncToLocal: serverState.updatedAt > 0,
    };
  }

  const localTs = Number(localState!.updatedAt) || 0;
  const serverTs = Number(serverState!.updatedAt) || 0;

  if (localTs > serverTs) {
    return {
      state: localState!,
      shouldSyncToServer: true,
      shouldSyncToLocal: false,
    };
  }

  if (serverTs > localTs) {
    return {
      state: serverState!,
      shouldSyncToServer: false,
      shouldSyncToLocal: true,
    };
  }

  return {
    state: localTs > 0 ? localState! : serverState!,
    shouldSyncToServer: false,
    shouldSyncToLocal: false,
  };
}

/**
 * Registers an outreach/contact event on a lead and guarantees it enters the CRM funnel.
 */
export function registerLeadContact(
  lead: Lead,
  params: {
    channel: ContactLog['channel'];
    messagePreview: string;
    targetStage?: FunnelStage;
    author?: string;
    nowIso?: string;
  },
): Lead {
  const nowIso = params.nowIso || new Date().toISOString();
  const nextStage: FunnelStage =
    params.targetStage ?? (lead.stage === 'novo' ? 'mensagem_enviada' : lead.stage);

  const entry: ContactLog = {
    id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    channel: params.channel,
    messagePreview: params.messagePreview.slice(0, 220),
    createdAt: nowIso,
    author: params.author || lead.assignedRep || 'Equipe Comercial',
  };

  return {
    ...lead,
    stage: nextStage,
    lastContactedAt: nowIso,
    contactCount: lead.contactCount + 1,
    contactHistory: [entry, ...lead.contactHistory],
  };
}

/**
 * Updates a lead's funnel stage while keeping contact tracking consistent
 * whenever a lead transitions out of 'novo' into active CRM control.
 */
export function applyLeadStageChange(
  lead: Lead,
  nextStage: FunnelStage,
  nowIso: string = new Date().toISOString(),
  lossDetails?: { lossReason: string; mandatoryObs: string; author?: string },
): Lead {
  if (nextStage === 'perdido' && lossDetails) {
    const cleanObs = lossDetails.mandatoryObs.trim();
    const cleanReason = lossDetails.lossReason.trim();
    return {
      ...lead,
      stage: 'perdido',
      lossReason: cleanReason,
      mandatoryObs: cleanObs,
      contactCount: Math.max(1, lead.contactCount),
      lastContactedAt: lead.lastContactedAt || nowIso,
      contactHistory: [
        {
          id: `log-loss-${Date.now()}`,
          channel: 'nota',
          messagePreview: `Marcado como Perdido (${cleanReason}): ${cleanObs}`.slice(0, 220),
          createdAt: nowIso,
          author: lossDetails.author || lead.assignedRep || 'Equipe Comercial',
        },
        ...lead.contactHistory,
      ],
    };
  }

  if (lead.stage === nextStage) return lead;

  const enteringActiveCrm = lead.stage === 'novo' && nextStage !== 'novo' && nextStage !== 'perdido';
  if (!enteringActiveCrm) {
    return {
      ...lead,
      stage: nextStage,
    };
  }

  const alreadyHasContact = lead.contactCount > 0 && lead.lastContactedAt !== null;
  return {
    ...lead,
    stage: nextStage,
    contactCount: alreadyHasContact ? lead.contactCount : Math.max(1, lead.contactCount),
    lastContactedAt: lead.lastContactedAt || nowIso,
    contactHistory: alreadyHasContact
      ? lead.contactHistory
      : [
          {
            id: `log-stage-${Date.now()}`,
            channel: 'nota',
            messagePreview: `Movido manualmente para o Funil CRM (${nextStage}).`,
            createdAt: nowIso,
            author: lead.assignedRep || 'Equipe Comercial',
          },
          ...lead.contactHistory,
        ],
  };
}

export interface LeadDetailsPatch {
  name?: string;
  contactPerson?: string;
  email?: string;
  phone?: string;
  website?: string | null;
  address?: string;
  city?: string;
  niche?: string;
  segment?: string;
  socialLinks?: SocialLinks;
  serviceModel?: ServiceDeliveryModel;
  lossReason?: string;
  mandatoryObs?: string;
  notes?: string;
}

/**
 * Edits contact data on a lead and automatically recalculates WhatsApp number,
 * website classification, social status, and recommended services.
 */
export function updateLeadDetails(lead: Lead, patch: LeadDetailsPatch): Lead {
  const nextPhone = patch.phone !== undefined ? patch.phone.trim() : lead.phone;
  const nextWhatsapp = normalizeBrazilianPhoneToWhatsApp(nextPhone);

  let nextWebsite = lead.website;
  if (patch.website !== undefined) {
    nextWebsite = patch.website && patch.website.trim() ? sanitizeHttpUrl(patch.website) : null;
  }

  const { websiteStatus, extractedSocial } = classifyWebsite(nextWebsite);

  const rawSocial: SocialLinks = patch.socialLinks !== undefined ? patch.socialLinks : lead.socialLinks;
  const mergedSocial: SocialLinks = {
    instagram: sanitizeHttpUrl(rawSocial.instagram) || extractedSocial.instagram || undefined,
    facebook: sanitizeHttpUrl(rawSocial.facebook) || extractedSocial.facebook || undefined,
    linkedin: sanitizeHttpUrl(rawSocial.linkedin) || extractedSocial.linkedin || undefined,
  };

  const hasExplicitSocial = Boolean(
    mergedSocial.instagram || mergedSocial.facebook || mergedSocial.linkedin,
  );
  const nextSocialStatus =
    hasExplicitSocial || patch.socialLinks !== undefined
      ? evaluateSocialStatus(mergedSocial)
      : lead.socialStatus;

  const recommendedServices = recommendServices({
    websiteStatus,
    socialStatus: nextSocialStatus,
    gmnFreshness: lead.gmnFreshness,
    rating: lead.rating,
    reviewCount: lead.reviewCount,
  });

  return {
    ...lead,
    name: patch.name !== undefined ? patch.name.trim() || lead.name : lead.name,
    contactPerson: patch.contactPerson !== undefined ? patch.contactPerson.trim() : lead.contactPerson,
    email: patch.email !== undefined ? patch.email.trim() : lead.email,
    phone: nextPhone,
    whatsappNormalized: nextWhatsapp,
    website: nextWebsite,
    websiteStatus,
    address: patch.address !== undefined ? patch.address.trim() : lead.address,
    city: patch.city !== undefined ? patch.city.trim() : lead.city,
    niche: patch.niche !== undefined ? patch.niche.trim() : lead.niche,
    segment: patch.segment !== undefined ? patch.segment.trim() : lead.segment,
    socialLinks: mergedSocial,
    socialStatus: nextSocialStatus,
    serviceModel: patch.serviceModel !== undefined ? patch.serviceModel : lead.serviceModel,
    lossReason: patch.lossReason !== undefined ? patch.lossReason : lead.lossReason,
    mandatoryObs: patch.mandatoryObs !== undefined ? patch.mandatoryObs : lead.mandatoryObs,
    notes: patch.notes !== undefined ? patch.notes : lead.notes,
    recommendedServices,
  };
}

/**
 * Deletes a list from CRM state.
 * By default, removes uncontacted leads belonging to that list while preserving leads
 * already in the CRM funnel (re-assigning their listId to 'crm-avulso').
 */
export function deleteListFromState(
  state: CrmPersistedState,
  listId: string,
  options: { removeContactedLeads?: boolean; nowMs?: number } = {},
): {
  nextState: CrmPersistedState;
  removedLeadsCount: number;
  preservedCrmLeadsCount: number;
} {
  const removeContacted = Boolean(options.removeContactedLeads);
  const nextLists = state.lists.filter((l) => l.id !== listId);

  let removedLeadsCount = 0;
  let preservedCrmLeadsCount = 0;

  const nextLeads: Lead[] = [];
  for (const lead of state.leads) {
    if (lead.listId !== listId) {
      nextLeads.push(lead);
      continue;
    }

    const inCrm = isLeadInCrmFunnel(lead);
    if (inCrm && !removeContacted) {
      preservedCrmLeadsCount += 1;
      nextLeads.push({ ...lead, listId: 'crm-avulso' });
    } else {
      removedLeadsCount += 1;
    }
  }

  return {
    nextState: {
      lists: nextLists,
      leads: nextLeads,
      argumentsDb: state.argumentsDb,
      updatedAt: options.nowMs ?? Date.now(),
      version: CRM_STATE_VERSION,
    },
    removedLeadsCount,
    preservedCrmLeadsCount,
  };
}

/**
 * Merges newly prospected list & leads directly into client state without losing local edits.
 */
export function mergeProspectedResults(
  state: CrmPersistedState,
  newList: LeadList,
  newLeads: Lead[],
  nowMs: number = Date.now(),
): {
  nextState: CrmPersistedState;
  addedCount: number;
  skippedDuplicates: number;
} {
  const existingIds = new Set(state.leads.map((l) => l.id));
  const uniqueNewLeads = newLeads.filter((l) => !existingIds.has(l.id)).map(normalizeLead);
  const skippedDuplicates = newLeads.length - uniqueNewLeads.length;

  const hasList = state.lists.some((l) => l.id === newList.id);
  const nextLists = hasList ? state.lists : [newList, ...state.lists];

  return {
    nextState: {
      lists: nextLists,
      leads: [...uniqueNewLeads, ...state.leads],
      argumentsDb: state.argumentsDb,
      updatedAt: nowMs,
      version: CRM_STATE_VERSION,
    },
    addedCount: uniqueNewLeads.length,
    skippedDuplicates,
  };
}

/**
 * Safely merges an imported JSON backup with existing state without losing records.
 */
export function mergeBackupIntoState(
  current: CrmPersistedState,
  backupJson: string,
  mode: 'merge' | 'replace' = 'merge',
  nowMs: number = Date.now(),
): { ok: true; nextState: CrmPersistedState; importedLeads: number; importedArgs: number } | { ok: false; error: string } {
  try {
    const parsed = JSON.parse(backupJson) as Partial<CrmPersistedState>;
    if (!Array.isArray(parsed.leads) || !Array.isArray(parsed.lists)) {
      return { ok: false, error: 'Arquivo JSON inválido: listas e leads não encontrados.' };
    }

    const incomingLeads = parsed.leads.map(normalizeLead);
    const incomingLists = parsed.lists;
    const incomingArgs = Array.isArray(parsed.argumentsDb) ? parsed.argumentsDb : [];

    if (mode === 'replace') {
      return {
        ok: true,
        nextState: {
          lists: incomingLists,
          leads: incomingLeads,
          argumentsDb: incomingArgs.length > 0 ? incomingArgs : current.argumentsDb,
          updatedAt: nowMs,
          version: CRM_STATE_VERSION,
        },
        importedLeads: incomingLeads.length,
        importedArgs: incomingArgs.length,
      };
    }

    const existingListIds = new Set(current.lists.map((l) => l.id));
    const existingLeadIds = new Set(current.leads.map((l) => l.id));
    const existingArgIds = new Set(current.argumentsDb.map((a) => a.id));

    const addedLists = incomingLists.filter((l) => !existingListIds.has(l.id));
    const addedLeads = incomingLeads.filter((l) => !existingLeadIds.has(l.id));
    const addedArgs = incomingArgs.filter((a) => !existingArgIds.has(a.id));

    return {
      ok: true,
      nextState: {
        lists: [...addedLists, ...current.lists],
        leads: [...addedLeads, ...current.leads],
        argumentsDb: [...addedArgs, ...current.argumentsDb],
        updatedAt: nowMs,
        version: CRM_STATE_VERSION,
      },
      importedLeads: addedLeads.length,
      importedArgs: addedArgs.length,
    };
  } catch {
    return { ok: false, error: 'Não foi possível ler o arquivo JSON de backup.' };
  }
}

export function argumentsToCsv(args: ArgumentEntry[]): string {
  const headers = ['Nicho', 'Assunto', 'Head', 'Resumo / Argumento', 'Link Fonte', 'Origem', 'Atualizado Em'];
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = args.map((a) => [
    a.niche,
    a.topic,
    a.head,
    a.summary,
    a.sourceLink,
    a.source,
    a.updatedAt,
  ]);
  return [headers.map(esc).join(','), ...rows.map((r) => r.map(esc).join(','))].join('\n');
}
