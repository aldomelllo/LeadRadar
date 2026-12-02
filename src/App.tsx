import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  BookOpen,
  Building2,
  CalendarClock,
  Contact,
  Download,
  Filter,
  Kanban,
  Layers,
  List as ListIcon,
  Loader2,
  LogOut,
  Map as MapIcon,
  Menu,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  UserCircle2,
  X,
} from 'lucide-react';
import type {
  AppSectionId,
  ArgumentEntry,
  FunnelStage,
  Lead,
  LeadList,
  UserProfilePublic,
} from './types/lead';
import { INITIAL_LEADS, INITIAL_LISTS } from './data/presetLists';
import {
  LOSS_REASON_OPTIONS,
  evaluateOperatingStatus,
  leadsToCsv,
} from './utils/leadAudit';
import {
  CRM_STATE_VERSION,
  CRM_STORAGE_KEY,
  DEFAULT_WORKSPACE_ID,
  applyLeadStageChange,
  createInitialPersistedState,
  deleteListFromState,
  getWorkspaceStorageKey,
  isLeadInCrmFunnel,
  mergeBackupIntoState,
  mergeProspectedResults,
  normalizePersistedState,
  reconcileCrmState,
  type CrmPersistedState,
} from './utils/crmState';
import { ProspectingModal } from './components/ProspectingModal';
import { LeadsTableView } from './components/LeadsTableView';
import { LeadsMapView } from './components/LeadsMapView';
import { FunnelKanbanView } from './components/FunnelKanbanView';
import { FollowUpsView } from './components/FollowUpsView';
import { PresetListsView } from './components/PresetListsView';
import { LeadDetailDrawer } from './components/LeadDetailDrawer';
import { LossReasonModal } from './components/LossReasonModal';
import { ContactsCrmView } from './components/ContactsCrmView';
import { ArgumentsBaseView } from './components/ArgumentsBaseView';
import { ReportsExportView } from './components/ReportsExportView';
import { ProfileAuthView } from './components/ProfileAuthView';
import { LoginGateScreen } from './components/LoginGateScreen';
import {
  canAccessSection,
  getFirstAllowedSection,
  isAdminRole,
} from './utils/authUtils';

type ActiveSection = AppSectionId;

type NeedFilter = 'todos' | 'sem_site' | 'sem_redes' | 'gmn_parado' | 'nao_contatados';

function readLocalCrmState(workspaceId?: string | null): CrmPersistedState | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const wsId = (workspaceId || DEFAULT_WORKSPACE_ID).trim() || DEFAULT_WORKSPACE_ID;
    const isDefault = wsId === DEFAULT_WORKSPACE_ID;
    const scopedKey = getWorkspaceStorageKey(wsId);
    const raw =
      window.localStorage.getItem(scopedKey) ??
      (isDefault ? window.localStorage.getItem(CRM_STORAGE_KEY) : null);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CrmPersistedState>;
    if (!Array.isArray(parsed.lists) || !Array.isArray(parsed.leads)) return null;
    return normalizePersistedState(
      parsed,
      isDefault ? INITIAL_LISTS : [],
      isDefault ? INITIAL_LEADS : [],
    );
  } catch {
    return null;
  }
}

function writeLocalCrmState(state: CrmPersistedState, workspaceId?: string | null): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const scopedKey = getWorkspaceStorageKey(workspaceId);
    window.localStorage.setItem(scopedKey, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

export default function App() {
  const initialState = useMemo(
    () => createInitialPersistedState(INITIAL_LISTS, INITIAL_LEADS, 0),
    [],
  );

  const [crmState, setCrmState] = useState<CrmPersistedState>(initialState);
  const stateRef = useRef<CrmPersistedState>(initialState);
  stateRef.current = crmState;

  const lists = crmState.lists;
  const leads = crmState.leads;
  const argumentsDb = crmState.argumentsDb;
  const [isLoaded, setIsLoaded] = useState(false);
  const [confirmDeleteSelectedList, setConfirmDeleteSelectedList] = useState(false);

  // Auth session restored automatically from HttpOnly cookie via /api/auth/status
  const [authBooting, setAuthBooting] = useState(true);
  const [initialHasProfiles, setInitialHasProfiles] = useState<boolean | null>(null);
  const [storageMode, setStorageMode] = useState<string | null>(null);
  const [isPersistentStorage, setIsPersistentStorage] = useState<boolean>(true);
  const [ephemeralBannerDismissed, setEphemeralBannerDismissed] = useState(false);
  const [syncWarning, setSyncWarning] = useState<string | null>(null);

  const [currentUser, setCurrentUser] = useState<UserProfilePublic | null>(null);
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [logoutNotice, setLogoutNotice] = useState<string | null>(null);
  const authTokenRef = useRef<string | null>(null);
  authTokenRef.current = authToken;
  const workspaceIdRef = useRef<string>(DEFAULT_WORKSPACE_ID);
  workspaceIdRef.current = currentUser?.workspaceId || DEFAULT_WORKSPACE_ID;

  const [mapsApiKey, setMapsApiKey] = useState<string>(
    import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '',
  );
  const [quotaExceeded, setQuotaExceeded] = useState(false);

  const [activeSection, setActiveSection] = useState<ActiveSection>('prospeccao');
  const [viewMode, setViewMode] = useState<'tabela' | 'mapa'>('tabela');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [isProspectModalOpen, setIsProspectModalOpen] = useState(false);
  const [selectedLeadId, setSelectedLeadId] = useState<string | null>(null);
  const [pendingLossLeadId, setPendingLossLeadId] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  // Filters (Prospecção GMN)
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedListId, setSelectedListId] = useState<string>('todas');
  const [selectedCity, setSelectedCity] = useState<string>('todas');
  const [selectedStage, setSelectedStage] = useState<string>('todas');
  const [hoursFilter, setHoursFilter] = useState<string>('todos');
  const [lossReasonFilter, setLossReasonFilter] = useState<string>('todos');
  const [needFilter, setNeedFilter] = useState<NeedFilter>('todos');

  const notifiedFollowUpsRef = useRef<Set<string>>(new Set());

  // Restore active HttpOnly cookie session on initial load so reloads don't force re-login
  useEffect(() => {
    let active = true;
    fetch('/api/auth/status', { credentials: 'same-origin' })
      .then((res) => (res.ok ? res.json() : null))
      .then(
        (
          data: {
            hasProfiles?: boolean;
            currentUser?: UserProfilePublic | null;
            token?: string;
            storageMode?: string;
            isPersistent?: boolean;
          } | null,
        ) => {
          if (!active || !data) return;
          setInitialHasProfiles(Boolean(data.hasProfiles));
          if (data.storageMode) setStorageMode(data.storageMode);
          if (typeof data.isPersistent === 'boolean') setIsPersistentStorage(data.isPersistent);

          if (data.currentUser && data.token) {
            const wsId = data.currentUser.workspaceId || DEFAULT_WORKSPACE_ID;
            const localWs = readLocalCrmState(wsId);
            if (localWs) {
              stateRef.current = localWs;
              setCrmState(localWs);
            } else if (wsId !== DEFAULT_WORKSPACE_ID) {
              const clean = createInitialPersistedState([], [], 0);
              stateRef.current = clean;
              setCrmState(clean);
            }
            setCurrentUser(data.currentUser);
            setAuthToken(data.token);
            setActiveSection(getFirstAllowedSection(data.currentUser));
          }
        },
      )
      .catch(() => {
        if (active) setInitialHasProfiles(true);
      })
      .finally(() => {
        if (active) setAuthBooting(false);
      });

    return () => {
      active = false;
    };
  }, []);

  // Listen to Google Maps Demo Key quota exceeded events
  useEffect(() => {
    const handleQuota = () => setQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', handleQuota);
    return () => window.removeEventListener('gmp-quota-exceeded', handleQuota);
  }, []);

  const pushStateToServer = useCallback((nextState: CrmPersistedState) => {
    const token = authTokenRef.current;
    if (!token) return;
    fetch('/api/state', {
      method: 'PUT',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      // Do NOT use keepalive: true here — browsers hard-cap keepalive payloads at 64 KB,
      // which rejects CRM states as soon as ~25+ leads are collected.
      body: JSON.stringify(nextState),
    })
      .then(async (res) => {
        if (res.ok) {
          setSyncWarning(null);
        } else if (res.status === 401) {
          setSyncWarning('Sessão expirada ao sincronizar. Faça login novamente.');
        } else if (res.status === 413) {
          setSyncWarning('Base excedeu o limite de envio (4 MB). Exporte um backup JSON.');
        } else {
          let detail = '';
          try {
            const payload = (await res.json()) as { error?: string };
            if (payload?.error) detail = ` (${payload.error})`;
          } catch {
            // ignore non-JSON body
          }
          setSyncWarning(
            `Alterações salvas localmente, mas falhou a sincronização com o servidor (HTTP ${res.status})${detail}.`,
          );
        }
      })
      .catch(() => {
        setSyncWarning('Sem conexão com o servidor. Alterações mantidas localmente neste navegador.');
      });
  }, []);

  const commitState = useCallback(
    (updater: (prev: CrmPersistedState) => CrmPersistedState) => {
      const next = updater(stateRef.current);
      const stamped: CrmPersistedState = {
        ...next,
        updatedAt: next.updatedAt > 0 ? next.updatedAt : Date.now(),
        version: CRM_STATE_VERSION,
      };
      stateRef.current = stamped;
      setCrmState(stamped);
      writeLocalCrmState(stamped, workspaceIdRef.current);
      pushStateToServer(stamped);
      return stamped;
    },
    [pushStateToServer],
  );

  // Hydrate CRM state & config ONLY after the user is authenticated with a valid session
  useEffect(() => {
    if (!authToken || !currentUser) return;
    let active = true;
    const wsId = currentUser.workspaceId || DEFAULT_WORKSPACE_ID;
    const isDefaultWs = wsId === DEFAULT_WORKSPACE_ID;

    async function hydrate() {
      try {
        const headers = { Authorization: `Bearer ${authToken}` };
        const [stateRes, configRes] = await Promise.all([
          fetch('/api/state', { headers, credentials: 'same-origin' }),
          fetch('/api/config', { headers, credentials: 'same-origin' }),
        ]);

        if (!active) return;

        if (stateRes.status === 401) {
          setCurrentUser(null);
          setAuthToken(null);
          setLogoutNotice('Sua sessão expirou. Faça login novamente para continuar.');
          return;
        }

        if (configRes.ok) {
          const cfg = (await configRes.json()) as {
            mapsApiKey?: string | null;
            storageMode?: string;
            isPersistent?: boolean;
          };
          if (cfg.mapsApiKey) {
            setMapsApiKey((curr) => curr || cfg.mapsApiKey || '');
          }
          if (cfg.storageMode) setStorageMode(cfg.storageMode);
          if (typeof cfg.isPersistent === 'boolean') setIsPersistentStorage(cfg.isPersistent);
        }

        if (stateRes.ok) {
          const data = (await stateRes.json()) as Partial<CrmPersistedState>;
          const serverState =
            Array.isArray(data.lists) && Array.isArray(data.leads)
              ? normalizePersistedState(
                  data,
                  isDefaultWs ? INITIAL_LISTS : [],
                  isDefaultWs ? INITIAL_LEADS : [],
                )
              : null;
          const localState = readLocalCrmState(wsId);
          const fallback = createInitialPersistedState(
            isDefaultWs ? INITIAL_LISTS : [],
            isDefaultWs ? INITIAL_LEADS : [],
            0,
          );
          const reconciled = reconcileCrmState(localState, serverState, fallback);

          stateRef.current = reconciled.state;
          setCrmState(reconciled.state);
          setSyncWarning(null);

          if (reconciled.shouldSyncToLocal) {
            writeLocalCrmState(reconciled.state, wsId);
          }
          if (reconciled.shouldSyncToServer) {
            pushStateToServer(reconciled.state);
          }
        }
      } catch {
        // Keep workspace-scoped localStorage or fallback data gracefully
      } finally {
        if (active) setIsLoaded(true);
      }
    }

    hydrate();
    return () => {
      active = false;
    };
  }, [authToken, currentUser?.id, currentUser?.workspaceId, pushStateToServer]);

  // Keep activeSection within user's permitted screens whenever user changes
  useEffect(() => {
    if (!currentUser) return;
    if (!canAccessSection(currentUser, activeSection)) {
      setActiveSection(getFirstAllowedSection(currentUser));
    }
  }, [currentUser, activeSection]);

  const handleAuthenticated = useCallback(
    (
      user: UserProfilePublic,
      token: string,
      storageInfo?: { storageMode?: string; isPersistent?: boolean },
    ) => {
      const wsId = user.workspaceId || DEFAULT_WORKSPACE_ID;
      const isDefaultWs = wsId === DEFAULT_WORKSPACE_ID;
      const localWs = readLocalCrmState(wsId);
      const nextInitial =
        localWs ??
        createInitialPersistedState(
          isDefaultWs ? INITIAL_LISTS : [],
          isDefaultWs ? INITIAL_LEADS : [],
          0,
        );

      stateRef.current = nextInitial;
      setCrmState(nextInitial);
      setIsLoaded(false);
      setSyncWarning(null);
      setLogoutNotice(null);
      setInitialHasProfiles(true);
      if (storageInfo?.storageMode) setStorageMode(storageInfo.storageMode);
      if (typeof storageInfo?.isPersistent === 'boolean') {
        setIsPersistentStorage(storageInfo.isPersistent);
      }
      setCurrentUser(user);
      setAuthToken(token);
      setActiveSection(getFirstAllowedSection(user));
    },
    [],
  );

  const handleLogout = useCallback(() => {
    const token = authTokenRef.current;
    if (token) {
      fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { Authorization: `Bearer ${token}` },
      }).catch(() => {});
    }
    // Clear auth session & open drawers, NEVER clear workspace localStorage CRM data
    setCurrentUser(null);
    setAuthToken(null);
    setSelectedLeadId(null);
    setPendingLossLeadId(null);
    setIsProspectModalOpen(false);
    setMobileMenuOpen(false);
    setToastMessage(null);
    setSyncWarning(null);
    setInitialHasProfiles(null);
    const neutral = createInitialPersistedState([], [], 0);
    stateRef.current = neutral;
    setCrmState(neutral);
    setLogoutNotice('Sessão encerrada com segurança. Informe seu usuário e senha para entrar novamente.');
  }, []);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage((curr) => (curr === msg ? null : curr));
    }, 4500);
  }, []);

  // Automated follow-up reminder checker
  useEffect(() => {
    const checkDueReminders = () => {
      const now = Date.now();
      for (const lead of leads) {
        for (const fu of lead.followUps) {
          if (fu.completed || notifiedFollowUpsRef.current.has(fu.id)) continue;
          const dueMs = Date.parse(fu.dueAt);
          if (!Number.isNaN(dueMs) && dueMs <= now) {
            notifiedFollowUpsRef.current.add(fu.id);
            if (
              typeof window !== 'undefined' &&
              'Notification' in window &&
              window.Notification.permission === 'granted'
            ) {
              new window.Notification(`Follow-up: ${lead.name}`, {
                body: fu.note || 'Lembrete programado para agora.',
              });
            }
          }
        }
      }
    };

    checkDueReminders();
    const timer = setInterval(checkDueReminders, 60_000);
    return () => clearInterval(timer);
  }, [leads]);

  const handleUpdateLead = useCallback(
    (leadId: string, updater: (prev: Lead) => Lead) => {
      const prevLead = stateRef.current.leads.find((l) => l.id === leadId);
      const wasInCrm = prevLead ? isLeadInCrmFunnel(prevLead) : false;

      const updatedState = commitState((prev) => ({
        ...prev,
        leads: prev.leads.map((l) => (l.id === leadId ? updater(l) : l)),
        updatedAt: Date.now(),
      }));

      const nextLead = updatedState.leads.find((l) => l.id === leadId);
      if (nextLead && !wasInCrm && isLeadInCrmFunnel(nextLead)) {
        showToast(`"${nextLead.name}" entrou no Funil CRM para acompanhamento.`);
      }
    },
    [commitState, showToast],
  );

  // Intercept any move to 'perdido' so mandatory OBS modal is always required
  const handleRequestStageChange = useCallback(
    (leadId: string, nextStage: FunnelStage) => {
      if (nextStage === 'perdido') {
        setPendingLossLeadId(leadId);
        return;
      }
      handleUpdateLead(leadId, (prev) => applyLeadStageChange(prev, nextStage));
    },
    [handleUpdateLead],
  );

  const handleConfirmLossReason = useCallback(
    (payload: { lossReason: string; mandatoryObs: string }) => {
      if (!pendingLossLeadId) return;
      const targetId = pendingLossLeadId;
      setPendingLossLeadId(null);
      handleUpdateLead(targetId, (prev) =>
        applyLeadStageChange(prev, 'perdido', new Date().toISOString(), {
          lossReason: payload.lossReason,
          mandatoryObs: payload.mandatoryObs,
          author: currentUser?.name,
        }),
      );
      showToast('Lead marcado como Perdido com OBS registrada para filtros futuros.');
    },
    [pendingLossLeadId, handleUpdateLead, currentUser?.name, showToast],
  );

  const handleCreateManualLead = useCallback(
    (lead: Lead) => {
      commitState((prev) => ({
        ...prev,
        leads: [lead, ...prev.leads],
        updatedAt: Date.now(),
      }));
      showToast(`Contato "${lead.name}" cadastrado no CRM.`);
    },
    [commitState, showToast],
  );

  const handleAddArgument = useCallback(
    (entry: Omit<ArgumentEntry, 'id' | 'createdAt' | 'updatedAt'>) => {
      const now = new Date().toISOString();
      const created: ArgumentEntry = {
        ...entry,
        id: `arg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        createdAt: now,
        updatedAt: now,
      };
      commitState((prev) => ({
        ...prev,
        argumentsDb: [created, ...prev.argumentsDb],
        updatedAt: Date.now(),
      }));
      showToast(`Argumento "${created.head}" salvo na Base FAQ.`);
    },
    [commitState, showToast],
  );

  const handleUpdateArgument = useCallback(
    (id: string, patch: Partial<ArgumentEntry>) => {
      commitState((prev) => ({
        ...prev,
        argumentsDb: prev.argumentsDb.map((a) =>
          a.id === id ? { ...a, ...patch, updatedAt: new Date().toISOString() } : a,
        ),
        updatedAt: Date.now(),
      }));
      showToast('Argumento atualizado na Base FAQ.');
    },
    [commitState, showToast],
  );

  const handleDeleteArgument = useCallback(
    (id: string) => {
      commitState((prev) => ({
        ...prev,
        argumentsDb: prev.argumentsDb.filter((a) => a.id !== id),
        updatedAt: Date.now(),
      }));
      showToast('Argumento removido da Base FAQ.');
    },
    [commitState, showToast],
  );

  const handleImportBackup = useCallback(
    (backupJson: string, mode: 'merge' | 'replace'): { ok: boolean; message: string } => {
      const result = mergeBackupIntoState(stateRef.current, backupJson, mode);
      if (!result.ok) {
        showToast(result.error);
        return { ok: false, message: result.error };
      }
      commitState(() => result.nextState);
      const msg =
        mode === 'merge'
          ? `Backup mesclado (+${result.importedLeads} lead(s), +${result.importedArgs} argumento(s)) sem perder seus dados.`
          : `Backup restaurado (${result.importedLeads} lead(s), ${result.importedArgs} argumento(s)).`;
      showToast(msg);
      return { ok: true, message: msg };
    },
    [commitState, showToast],
  );

  const handleToggleFollowUp = useCallback(
    (leadId: string, followUpId: string) => {
      handleUpdateLead(leadId, (prev) => ({
        ...prev,
        followUps: prev.followUps.map((f) =>
          f.id === followUpId ? { ...f, completed: !f.completed } : f,
        ),
      }));
    },
    [handleUpdateLead],
  );

  const handleSnoozeFollowUp = useCallback(
    (leadId: string, followUpId: string, addDays: number) => {
      handleUpdateLead(leadId, (prev) => ({
        ...prev,
        followUps: prev.followUps.map((f) => {
          if (f.id !== followUpId) return f;
          const base = Math.max(Date.now(), Date.parse(f.dueAt) || Date.now());
          const nextDue = new Date(base + addDays * 86_400_000).toISOString();
          return { ...f, dueAt: nextDue };
        }),
      }));
      showToast(`Follow-up reagendado em +${addDays} dias.`);
    },
    [handleUpdateLead, showToast],
  );

  const handleDeleteList = useCallback(
    (listId: string, options: { removeContactedLeads: boolean } = { removeContactedLeads: false }) => {
      if (!currentUser?.permissions.excluirListas) {
        showToast('Seu perfil não tem permissão para excluir listas.');
        return;
      }
      const targetList = stateRef.current.lists.find((l) => l.id === listId);
      if (!targetList) return;

      const result = deleteListFromState(stateRef.current, listId, {
        removeContactedLeads: options.removeContactedLeads,
      });

      commitState(() => result.nextState);

      if (selectedListId === listId) {
        setSelectedListId('todas');
      }
      setConfirmDeleteSelectedList(false);

      if (selectedLeadId && !result.nextState.leads.some((l) => l.id === selectedLeadId)) {
        setSelectedLeadId(null);
      }

      const preservedNote =
        result.preservedCrmLeadsCount > 0
          ? ` ${result.preservedCrmLeadsCount} lead(s) já no Funil CRM foram preservados.`
          : '';
      showToast(
        `Lista "${targetList.name}" excluída (${result.removedLeadsCount} lead(s) removido(s)).${preservedNote}`,
      );
    },
    [commitState, currentUser?.permissions.excluirListas, selectedLeadId, selectedListId, showToast],
  );

  const handleProspectSuccess = useCallback(
    (payload: {
      list: LeadList;
      leads: Lead[];
      totalFound: number;
      skippedDuplicates: number;
    }) => {
      const merged = mergeProspectedResults(stateRef.current, payload.list, payload.leads);
      commitState(() => merged.nextState);

      setActiveSection('prospeccao');
      setSelectedListId(payload.list.id);
      const totalSkipped = Math.max(payload.skippedDuplicates, merged.skippedDuplicates);
      showToast(
        `${merged.addedCount} novo(s) lead(s) salvo(s) em "${payload.list.name}"${
          totalSkipped > 0 ? ` (${totalSkipped} duplicado(s) ignorado(s))` : ''
        }.`,
      );
    },
    [commitState, showToast],
  );

  const cities = useMemo(() => {
    const set = new Set<string>();
    for (const l of leads) {
      if (l.city) set.add(l.city);
    }
    return Array.from(set).sort();
  }, [leads]);

  const filteredLeads = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return leads.filter((lead) => {
      if (selectedListId !== 'todas' && lead.listId !== selectedListId) return false;
      if (selectedCity !== 'todas' && lead.city !== selectedCity) return false;
      if (selectedStage !== 'todas' && lead.stage !== selectedStage) return false;

      if (hoursFilter !== 'todos') {
        const op = evaluateOperatingStatus(lead);
        if (op.state !== hoursFilter) return false;
      }

      if (lossReasonFilter !== 'todos') {
        if (lossReasonFilter === 'com_obs') {
          if (!lead.lossReason && !lead.mandatoryObs) return false;
        } else if (lead.lossReason !== lossReasonFilter) {
          return false;
        }
      }

      if (needFilter === 'sem_site' && lead.websiteStatus === 'proprio') return false;
      if (
        needFilter === 'sem_redes' &&
        (lead.socialStatus === 'ativo' || lead.socialStatus === 'parcial')
      ) {
        return false;
      }
      if (
        needFilter === 'gmn_parado' &&
        lead.gmnFreshness !== 'desatualizada' &&
        lead.gmnFreshness !== 'sem_atividade'
      ) {
        return false;
      }
      if (needFilter === 'nao_contatados' && isLeadInCrmFunnel(lead)) {
        return false;
      }

      if (q) {
        const hay = `${lead.name} ${lead.niche} ${lead.segment} ${lead.city} ${lead.phone} ${lead.address} ${lead.lossReason || ''} ${lead.mandatoryObs || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }

      return true;
    });
  }, [
    leads,
    searchQuery,
    selectedListId,
    selectedCity,
    selectedStage,
    hoursFilter,
    lossReasonFilter,
    needFilter,
  ]);

  const metrics = useMemo(() => {
    const total = leads.length;
    const withoutSite = leads.filter((l) => l.websiteStatus !== 'proprio').length;
    const outdatedGmn = leads.filter(
      (l) => l.gmnFreshness === 'desatualizada' || l.gmnFreshness === 'sem_atividade',
    ).length;
    const contacted = leads.filter((l) => isLeadInCrmFunnel(l)).length;
    const closed = leads.filter((l) => l.stage === 'fechado').length;
    const lost = leads.filter((l) => l.stage === 'perdido').length;
    const pendingFollowUps = leads.reduce(
      (sum, l) => sum + l.followUps.filter((f) => !f.completed).length,
      0,
    );
    return { total, withoutSite, outdatedGmn, contacted, closed, lost, pendingFollowUps };
  }, [leads]);

  const selectedLead = useMemo(
    () => leads.find((l) => l.id === selectedLeadId) || null,
    [leads, selectedLeadId],
  );

  const pendingLossLead = useMemo(
    () => leads.find((l) => l.id === pendingLossLeadId) || null,
    [leads, pendingLossLeadId],
  );

  const handleExportFilteredCsv = () => {
    const csv = leadsToCsv(filteredLeads);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `leads-gmn-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const sectionMeta: Record<ActiveSection, { title: string; subtitle: string }> = {
    prospeccao: {
      title: 'Prospecção Google Meu Negócio',
      subtitle: 'Diagnóstico de site, redes sociais, horário ao vivo e atualização real da ficha GMN',
    },
    contatos: {
      title: 'Contatos (CRM Editável)',
      subtitle: 'Corrija telefones, adicione sites encontrados por fora, redes sociais e filtre OBS de perda',
    },
    funil: {
      title: 'Funil Comercial (CRM)',
      subtitle: 'Controle anti-duplicidade e evolução até Google Meet, fechamento ou registro de perda',
    },
    followups: {
      title: 'Lembretes e Follow-ups',
      subtitle: 'Agenda de retornos programados para não perder nenhuma oportunidade',
    },
    argumentos: {
      title: 'Base de Argumentos & FAQ por Nicho',
      subtitle: 'Contra-argumentações embasadas com busca dirigida e aprovação manual antes de salvar',
    },
    listas: {
      title: 'Listas Pré-Prontas',
      subtitle: 'Bases segmentadas por nicho e região para ação rápida da equipe de vendas',
    },
    relatorios: {
      title: 'Relatórios, Exportação e Backup',
      subtitle: 'Exporte CSVs filtrados, audite motivos de perda (OBS) e salve backups completos em JSON',
    },
    perfil: {
      title: 'Perfil e Permissões de Acesso',
      subtitle: 'Gerencie sua senha, permissões por usuário da equipe e bloqueie a sessão com segurança',
    },
  };

  if (authBooting) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-slate-50 text-slate-600">
        <Loader2 className="h-6 w-6 animate-spin text-slate-900" />
        <p className="text-xs font-medium">Verificando sessão...</p>
      </div>
    );
  }

  // HARD AUTH LOCKOUT: While logged out, render ONLY the login screen with zero CRM access
  if (!currentUser || !authToken) {
    return (
      <LoginGateScreen
        onAuthenticated={handleAuthenticated}
        logoutNotice={logoutNotice}
        initialHasProfiles={initialHasProfiles}
        initialStorageMode={storageMode}
      />
    );
  }

  const userIsAdmin = isAdminRole(currentUser.role);
  const perms = currentUser.permissions;

  const allNavItems: Array<{
    id: ActiveSection;
    label: string;
    icon: React.FC<{ className?: string }>;
    count?: number;
  }> = [
    { id: 'prospeccao', label: 'Prospecção GMN', icon: Search, count: metrics.total },
    { id: 'contatos', label: 'Contatos CRM', icon: Contact, count: metrics.total },
    { id: 'funil', label: 'Funil CRM', icon: Kanban, count: metrics.contacted },
    { id: 'followups', label: 'Follow-ups', icon: CalendarClock, count: metrics.pendingFollowUps },
    { id: 'argumentos', label: 'Base de Argumentos', icon: BookOpen, count: argumentsDb.length },
    { id: 'listas', label: 'Listas Pré-Prontas', icon: Layers, count: lists.length },
    { id: 'relatorios', label: 'Relatórios & Backup', icon: BarChart3 },
    {
      id: 'perfil',
      label: userIsAdmin ? 'Perfil & Permissões' : 'Meu Perfil',
      icon: userIsAdmin ? ShieldCheck : UserCircle2,
    },
  ];

  const navItems = allNavItems.filter((item) => canAccessSection(currentUser, item.id));
  const safeSection: ActiveSection = canAccessSection(currentUser, activeSection)
    ? activeSection
    : getFirstAllowedSection(currentUser);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Required Google Maps Platform Demo Quota Banner */}
      {quotaExceeded && (
        <div className="sticky top-0 z-50 border-b border-amber-200 bg-amber-50 px-4 py-2.5 text-center text-xs text-amber-900 shadow-sm md:text-sm">
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="font-semibold text-amber-950 underline hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
        </div>
      )}

      {/* Ephemeral serverless storage warning when no persistent DB/KV is connected yet */}
      {storageMode === 'ephemeral' && !ephemeralBannerDismissed && (
        <div className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-950">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
              <span>
                <strong>Modo temporário (sem banco conectado):</strong> seu progresso fica salvo neste navegador, mas não sincroniza entre dispositivos até conectarmos o banco de dados.
              </span>
            </div>
            <div className="flex items-center gap-2">
              {perms.relatorios && (
                <button
                  type="button"
                  onClick={() => setActiveSection('relatorios')}
                  className="rounded-md border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100"
                >
                  Fazer Backup JSON
                </button>
              )}
              <button
                type="button"
                onClick={() => setEphemeralBannerDismissed(true)}
                className="rounded p-1 text-amber-700 hover:bg-amber-100"
                aria-label="Dispensar aviso"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {syncWarning && (
        <div className="border-b border-red-200 bg-red-50 px-4 py-2 text-xs font-medium text-red-900">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-center gap-3">
            <span>{syncWarning}</span>
            <button
              type="button"
              onClick={() => pushStateToServer(stateRef.current)}
              className="rounded-md border border-red-300 bg-white px-2.5 py-0.5 text-[11px] font-semibold text-red-800 hover:bg-red-100"
            >
              Sincronizar agora
            </button>
          </div>
        </div>
      )}

      <div className="flex min-h-screen">
        {/* Desktop Sidebar */}
        <aside className="hidden w-[256px] shrink-0 flex-col border-r border-slate-200 bg-white lg:sticky lg:top-0 lg:flex lg:h-screen">
          <div className="border-b border-slate-200 px-5 py-4">
            <span className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap">
              LeadRadar GMN
            </span>
            {currentUser.workspaceName && (
              <p className="mt-1 flex items-center gap-1.5 truncate text-[11px] font-medium text-slate-500">
                <Building2 className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                <span className="truncate">{currentUser.workspaceName}</span>
              </p>
            )}
          </div>

          <nav aria-label="Navegação principal" className="flex-1 space-y-1 overflow-y-auto p-3">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = safeSection === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveSection(item.id)}
                  className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-sm font-medium transition-colors whitespace-nowrap ${
                    isActive
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className="h-4 w-4 shrink-0" />
                    <span>{item.label}</span>
                  </span>
                  {typeof item.count === 'number' && (
                    <span
                      className={`font-mono text-xs tabular-nums ${
                        isActive ? 'text-slate-300' : 'text-slate-400'
                      }`}
                    >
                      {item.count}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          <div className="border-t border-slate-200 p-3.5 text-xs space-y-3">
            <div>
              <p className="font-semibold text-slate-800">Resumo da Operação</p>
              <dl className="mt-2 space-y-1.5 text-slate-600">
                <div className="flex items-center justify-between">
                  <dt>Sem site próprio</dt>
                  <dd className="font-mono font-semibold tabular-nums text-red-700">
                    {metrics.withoutSite}
                  </dd>
                </div>
                <div className="flex items-center justify-between">
                  <dt>GMN desatualizado</dt>
                  <dd className="font-mono font-semibold tabular-nums text-amber-700">
                    {metrics.outdatedGmn}
                  </dd>
                </div>
                <div className="flex items-center justify-between">
                  <dt>Fechados / Perdidos</dt>
                  <dd className="font-mono font-semibold tabular-nums">
                    <span className="text-emerald-700">{metrics.closed}</span>
                    <span className="mx-1 text-slate-300">/</span>
                    <span className="text-red-700">{metrics.lost}</span>
                  </dd>
                </div>
              </dl>
            </div>

            <div className="space-y-1.5">
              <button
                type="button"
                onClick={() => setActiveSection('perfil')}
                className="flex w-full items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-left hover:bg-slate-100"
              >
                <UserCircle2 className="h-4 w-4 shrink-0 text-slate-500" />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold text-slate-800">{currentUser.name}</p>
                  <p className="truncate text-[11px] text-slate-500">
                    @{currentUser.username} · {currentUser.role}
                  </p>
                </div>
              </button>
              <button
                type="button"
                onClick={handleLogout}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                <LogOut className="h-3.5 w-3.5" />
                Sair e Bloquear Tela
              </button>
            </div>
          </div>
        </aside>

        {/* Mobile Drawer Nav */}
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-40 flex lg:hidden">
            <div
              className="fixed inset-0 bg-slate-950/40"
              onClick={() => setMobileMenuOpen(false)}
              aria-hidden="true"
            />
            <aside className="relative z-10 flex w-64 flex-col border-r border-slate-200 bg-white">
              <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
                <span className="font-display text-lg font-bold text-slate-900">LeadRadar GMN</span>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  aria-label="Fechar menu"
                  className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              <nav className="flex-1 space-y-1 overflow-y-auto p-3">
                {navItems.map((item) => {
                  const Icon = item.icon;
                  const isActive = safeSection === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setActiveSection(item.id);
                        setMobileMenuOpen(false);
                      }}
                      className={`flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-sm font-medium ${
                        isActive
                          ? 'bg-slate-900 text-white'
                          : 'text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      <span className="flex items-center gap-2.5">
                        <Icon className="h-4 w-4" />
                        <span>{item.label}</span>
                      </span>
                      {typeof item.count === 'number' && (
                        <span className="font-mono text-xs tabular-nums">{item.count}</span>
                      )}
                    </button>
                  );
                })}
              </nav>
              <div className="border-t border-slate-200 p-3">
                <button
                  type="button"
                  onClick={handleLogout}
                  className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  Sair e Bloquear Tela
                </button>
              </div>
            </aside>
          </div>
        )}

        {/* Main Workspace */}
        <div className="flex min-w-0 flex-1 flex-col">
          {/* Top Bar */}
          <header className="flex items-center justify-between gap-4 border-b border-slate-200 bg-white px-4 py-3.5 sm:px-6">
            <div className="flex min-w-0 items-center gap-2.5">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                aria-label="Abrir menu de navegação"
                className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50 lg:hidden"
              >
                <Menu className="h-4 w-4" />
              </button>
              <div className="min-w-0">
                <h1 className="truncate text-sm font-bold text-slate-900 sm:text-lg">
                  {sectionMeta[safeSection].title}
                </h1>
                <p className="hidden truncate text-xs text-slate-500 sm:block">
                  {sectionMeta[safeSection].subtitle}
                </p>
              </div>
            </div>

            {perms.novaColeta && (
              <button
                type="button"
                onClick={() => setIsProspectModalOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-800 whitespace-nowrap shrink-0 sm:gap-2 sm:px-4 sm:text-sm"
              >
                <Plus className="h-4 w-4" />
                <span className="sm:hidden">Nova Coleta</span>
                <span className="hidden sm:inline">Nova Coleta GMN</span>
              </button>
            )}
          </header>

          <main className="flex-1 space-y-5 p-4 sm:p-6">
            {toastMessage && (
              <div
                role="status"
                className="flex items-center justify-between rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm font-medium text-blue-900"
              >
                <span>{toastMessage}</span>
                <button
                  type="button"
                  onClick={() => setToastMessage(null)}
                  aria-label="Dispensar aviso"
                  className="text-blue-700 hover:text-blue-950"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            )}

            {safeSection === 'prospeccao' && perms.prospeccao && (
              <>
                {/* 4-column KPI strip */}
                <section aria-label="Indicadores de prospecção" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                  <div className="rounded-xl border border-slate-200 bg-white px-4 py-3.5">
                    <p className="text-xs font-medium text-slate-500">Leads na Base</p>
                    <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-slate-900">
                      {metrics.total}
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-white px-4 py-3.5">
                    <p className="text-xs font-medium text-slate-500">Sem Site Institucional</p>
                    <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-red-700">
                      {metrics.withoutSite}
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-white px-4 py-3.5">
                    <p className="text-xs font-medium text-slate-500">GMN Desatualizado</p>
                    <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-amber-700">
                      {metrics.outdatedGmn}
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-white px-4 py-3.5">
                    <p className="text-xs font-medium text-slate-500">Já Contatados no Funil</p>
                    <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-emerald-700">
                      {metrics.contacted}
                    </p>
                  </div>
                </section>

                {/* Intuitive Filter & Control Toolbar */}
                <section
                  aria-label="Filtros de leads"
                  className="space-y-3 rounded-xl border border-slate-200 bg-white p-4"
                >
                  <div className="grid grid-cols-1 gap-2.5 md:grid-cols-12">
                    <div className="relative md:col-span-4">
                      <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                      <input
                        type="search"
                        aria-label="Buscar empresa, telefone, endereço ou OBS"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Buscar empresa, telefone, endereço ou OBS..."
                        className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
                      />
                    </div>

                    <select
                      aria-label="Filtrar por lista"
                      value={selectedListId}
                      onChange={(e) => {
                        setSelectedListId(e.target.value);
                        setConfirmDeleteSelectedList(false);
                      }}
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-800 focus:border-blue-600 focus:outline-none md:col-span-2"
                    >
                      <option value="todas">Todas listas ({lists.length})</option>
                      {lists.map((list) => (
                        <option key={list.id} value={list.id}>
                          {list.name}
                        </option>
                      ))}
                    </select>

                    <select
                      aria-label="Filtrar por cidade"
                      value={selectedCity}
                      onChange={(e) => setSelectedCity(e.target.value)}
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-800 focus:border-blue-600 focus:outline-none md:col-span-2"
                    >
                      <option value="todas">Todas cidades</option>
                      {cities.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>

                    <select
                      aria-label="Filtrar por etapa do funil"
                      value={selectedStage}
                      onChange={(e) => setSelectedStage(e.target.value)}
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-800 focus:border-blue-600 focus:outline-none md:col-span-2"
                    >
                      <option value="todas">Todas etapas</option>
                      <option value="novo">Novo Lead</option>
                      <option value="mensagem_enviada">Mensagem Enviada</option>
                      <option value="em_negociacao">Em Negociação</option>
                      <option value="meet_agendado">Meet Agendado</option>
                      <option value="fechado">Fechado</option>
                      <option value="perdido">Perdido</option>
                    </select>

                    <select
                      aria-label="Filtrar por status de funcionamento agora"
                      value={hoursFilter}
                      onChange={(e) => setHoursFilter(e.target.value)}
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-800 focus:border-blue-600 focus:outline-none md:col-span-2"
                    >
                      <option value="todos">Qualquer horário</option>
                      <option value="aberto">Aberto agora</option>
                      <option value="fechando_em_breve">Perto de fechar</option>
                      <option value="fechado">Fechado agora</option>
                      <option value="fechado_temporariamente">Fechado temp.</option>
                    </select>
                  </div>

                  {selectedListId !== 'todas' && perms.excluirListas && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
                      <span className="font-medium text-slate-700">
                        Lista selecionada:{' '}
                        <strong className="text-slate-900">
                          {lists.find((l) => l.id === selectedListId)?.name}
                        </strong>
                      </span>
                      {confirmDeleteSelectedList ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-red-800">
                            Excluir lista? Contatos já no Funil CRM serão mantidos.
                          </span>
                          <button
                            type="button"
                            onClick={() => handleDeleteList(selectedListId, { removeContactedLeads: false })}
                            className="rounded bg-red-700 px-2.5 py-1 font-semibold text-white hover:bg-red-800"
                          >
                            Confirmar exclusão
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteSelectedList(false)}
                            className="rounded border border-slate-300 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-100"
                          >
                            Cancelar
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteSelectedList(true)}
                          className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-white px-2.5 py-1 font-medium text-red-700 hover:bg-red-50 whitespace-nowrap shrink-0"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Excluir esta lista
                        </button>
                      )}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="mr-1 inline-flex items-center gap-1 text-xs font-medium text-slate-500">
                        <Filter className="h-3.5 w-3.5" />
                        Oportunidade:
                      </span>
                      {(
                        [
                          { id: 'todos', label: 'Todos' },
                          { id: 'sem_site', label: 'Sem Site' },
                          { id: 'sem_redes', label: 'Sem Redes' },
                          { id: 'gmn_parado', label: 'GMN Desatualizado' },
                          { id: 'nao_contatados', label: 'Nunca Contatados' },
                        ] as const
                      ).map((tab) => (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setNeedFilter(tab.id)}
                          className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                            needFilter === tab.id
                              ? 'bg-slate-900 text-white'
                              : 'bg-slate-100 text-slate-600 hover:bg-slate-200 hover:text-slate-900'
                          }`}
                        >
                          {tab.label}
                        </button>
                      ))}

                      <select
                        aria-label="Filtrar por motivo de perda / OBS"
                        value={lossReasonFilter}
                        onChange={(e) => setLossReasonFilter(e.target.value)}
                        className="ml-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-1.5 text-xs text-slate-700"
                      >
                        <option value="todos">Motivo Perda: Todos</option>
                        <option value="com_obs">Apenas com OBS de Perda</option>
                        {LOSS_REASON_OPTIONS.map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="flex items-center gap-2">
                      <div className="flex items-center rounded-lg bg-slate-100 p-1">
                        <button
                          type="button"
                          onClick={() => setViewMode('tabela')}
                          className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                            viewMode === 'tabela'
                              ? 'bg-white text-slate-900 shadow-sm'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          <ListIcon className="h-3.5 w-3.5" />
                          Lista
                        </button>
                        <button
                          type="button"
                          onClick={() => setViewMode('mapa')}
                          className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                            viewMode === 'mapa'
                              ? 'bg-white text-slate-900 shadow-sm'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          <MapIcon className="h-3.5 w-3.5" />
                          Mapa
                        </button>
                      </div>

                      {perms.exportarBackup && (
                        <button
                          type="button"
                          onClick={handleExportFilteredCsv}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                        >
                          <Download className="h-3.5 w-3.5" />
                          CSV ({filteredLeads.length})
                        </button>
                      )}
                    </div>
                  </div>
                </section>

                {!isLoaded ? (
                  <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-6">
                    <div className="h-5 w-48 animate-pulse rounded bg-slate-200" />
                    <div className="h-10 w-full animate-pulse rounded bg-slate-100" />
                    <div className="h-10 w-full animate-pulse rounded bg-slate-100" />
                  </div>
                ) : viewMode === 'tabela' ? (
                  <LeadsTableView
                    leads={filteredLeads}
                    selectedLeadId={selectedLeadId}
                    onSelectLead={(lead) => setSelectedLeadId(lead.id)}
                    onStageChange={handleRequestStageChange}
                  />
                ) : (
                  <LeadsMapView
                    leads={filteredLeads}
                    mapsApiKey={mapsApiKey}
                    onSelectLead={(lead) => setSelectedLeadId(lead.id)}
                  />
                )}
              </>
            )}

            {safeSection === 'contatos' && perms.contatos && (
              <ContactsCrmView
                leads={leads}
                lists={lists}
                onSelectLead={(lead) => setSelectedLeadId(lead.id)}
                onUpdateLead={handleUpdateLead}
                onRequestStageChange={handleRequestStageChange}
                onCreateManualLead={handleCreateManualLead}
              />
            )}

            {safeSection === 'funil' && perms.funil && (
              <FunnelKanbanView
                leads={leads}
                onSelectLead={(lead) => setSelectedLeadId(lead.id)}
                onStageChange={handleRequestStageChange}
              />
            )}

            {safeSection === 'followups' && perms.followups && (
              <FollowUpsView
                leads={leads}
                onSelectLead={(lead) => setSelectedLeadId(lead.id)}
                onToggleFollowUp={handleToggleFollowUp}
                onSnoozeFollowUp={handleSnoozeFollowUp}
              />
            )}

            {safeSection === 'argumentos' && perms.argumentos && (
              <ArgumentsBaseView
                argumentsDb={argumentsDb}
                authToken={authToken}
                canResearchAi={perms.pesquisarArgumentosIa}
                onAddArgument={handleAddArgument}
                onUpdateArgument={handleUpdateArgument}
                onDeleteArgument={handleDeleteArgument}
              />
            )}

            {safeSection === 'listas' && perms.listas && (
              <PresetListsView
                lists={lists}
                leads={leads}
                canProspect={perms.novaColeta}
                canDeleteLists={perms.excluirListas}
                canExport={perms.exportarBackup}
                onOpenListInProspector={(listId) => {
                  setSelectedListId(listId);
                  if (perms.prospeccao) {
                    setActiveSection('prospeccao');
                  } else if (perms.contatos) {
                    setActiveSection('contatos');
                  } else {
                    showToast('Seu perfil não possui acesso à tela de Prospecção GMN.');
                  }
                }}
                onOpenNewProspecting={() => {
                  if (perms.novaColeta) setIsProspectModalOpen(true);
                }}
                onDeleteList={handleDeleteList}
              />
            )}

            {safeSection === 'relatorios' && perms.relatorios && (
              <ReportsExportView
                crmState={crmState}
                lists={lists}
                leads={leads}
                argumentsDb={argumentsDb}
                canExportBackup={perms.exportarBackup}
                onSelectLead={(lead) => setSelectedLeadId(lead.id)}
                onImportBackup={handleImportBackup}
              />
            )}

            {safeSection === 'perfil' && (
              <ProfileAuthView
                currentUser={currentUser}
                authToken={authToken}
                storageMode={storageMode}
                isPersistent={isPersistentStorage}
                onLogout={handleLogout}
              />
            )}
          </main>
        </div>
      </div>

      {perms.novaColeta && (
        <ProspectingModal
          isOpen={isProspectModalOpen}
          authToken={authToken}
          onClose={() => setIsProspectModalOpen(false)}
          onSuccess={handleProspectSuccess}
        />
      )}

      <LeadDetailDrawer
        lead={selectedLead}
        argumentsDb={argumentsDb}
        authToken={authToken}
        currentUserName={currentUser.name}
        onClose={() => setSelectedLeadId(null)}
        onUpdateLead={handleUpdateLead}
        onRequestStageChange={handleRequestStageChange}
        onOpenFunnel={perms.funil ? () => setActiveSection('funil') : undefined}
      />

      <LossReasonModal
        lead={pendingLossLead}
        onCancel={() => setPendingLossLeadId(null)}
        onConfirm={handleConfirmLossReason}
      />
    </div>
  );
}
