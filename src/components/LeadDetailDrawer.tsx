import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Building2,
  CalendarPlus,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Edit3,
  ExternalLink,
  Globe,
  Loader2,
  MapPin,
  MessageSquare,
  Phone,
  PhoneCall,
  RefreshCw,
  Search,
  Sparkles,
  Video,
  X,
} from 'lucide-react';
import type {
  ArgumentEntry,
  FollowUpItem,
  FunnelStage,
  Lead,
  MeetSession,
  ServiceDeliveryModel,
  SocialLinks,
} from '../types/lead';
import {
  FUNNEL_STAGES,
  buildIcsInvite,
  buildSuggestedWhatsAppMessage,
  buildWhatsAppWebUrl,
  checkDuplicateContactGuard,
  evaluateOperatingStatus,
  generateGoogleCalendarMeetUrl,
  getServiceModelLabel,
  sanitizeHttpUrl,
} from '../utils/leadAudit';
import { applyLeadStageChange, registerLeadContact, updateLeadDetails } from '../utils/crmState';

interface LeadDetailDrawerProps {
  lead: Lead | null;
  argumentsDb: ArgumentEntry[];
  authToken: string;
  currentUserName?: string;
  onClose: () => void;
  onUpdateLead: (leadId: string, updater: (prev: Lead) => Lead) => void;
  onRequestStageChange: (leadId: string, nextStage: FunnelStage) => void;
  onOpenFunnel?: () => void;
}

export const LeadDetailDrawer: React.FC<LeadDetailDrawerProps> = ({
  lead,
  argumentsDb,
  authToken,
  currentUserName,
  onClose,
  onUpdateLead,
  onRequestStageChange,
  onOpenFunnel,
}) => {
  const [tone, setTone] = useState<'consultivo' | 'direto' | 'gmn'>('consultivo');
  const [messageText, setMessageText] = useState('');
  const [isSuggestingAi, setIsSuggestingAi] = useState(false);
  const [isEnrichingSocial, setIsEnrichingSocial] = useState(false);
  const [isRefreshingGmn, setIsRefreshingGmn] = useState(false);
  const [socialAuditFeedback, setSocialAuditFeedback] = useState<{
    type: 'success' | 'info' | 'error';
    text: string;
  } | null>(null);
  const [gmnRefreshFeedback, setGmnRefreshFeedback] = useState<string | null>(null);

  const [allowDuplicateOverride, setAllowDuplicateOverride] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [followUpSavedNotice, setFollowUpSavedNotice] = useState(false);
  const [contactSavedNotice, setContactSavedNotice] = useState<string | null>(null);
  const [notesSavedNotice, setNotesSavedNotice] = useState(false);
  const [showWeeklyHours, setShowWeeklyHours] = useState(false);
  const [showQuickContactEdit, setShowQuickContactEdit] = useState(false);

  // Editable fields inside drawer
  const [websiteInput, setWebsiteInput] = useState('');
  const [instagramInput, setInstagramInput] = useState('');
  const [facebookInput, setFacebookInput] = useState('');
  const [linkedinInput, setLinkedinInput] = useState('');
  const [notesInput, setNotesInput] = useState('');

  // Quick contact edit fields
  const [phoneInput, setPhoneInput] = useState('');
  const [addressInput, setAddressInput] = useState('');
  const [contactPersonInput, setContactPersonInput] = useState('');
  const [emailInput, setEmailInput] = useState('');
  const [serviceModelInput, setServiceModelInput] = useState<ServiceDeliveryModel>('fisico');

  // Follow-up form state
  const [followUpDate, setFollowUpDate] = useState(() => {
    const d = new Date(Date.now() + 2 * 86_400_000);
    d.setHours(10, 0, 0, 0);
    return d.toISOString().slice(0, 16);
  });
  const [followUpType, setFollowUpType] = useState<FollowUpItem['type']>('whatsapp');
  const [followUpNote, setFollowUpNote] = useState('Retornar sobre diagnóstico digital e proposta');

  // Google Meet form state
  const [meetTitle, setMeetTitle] = useState('');
  const [meetDate, setMeetDate] = useState(() => {
    const d = new Date(Date.now() + 86_400_000);
    d.setHours(15, 0, 0, 0);
    return d.toISOString().slice(0, 16);
  });

  useEffect(() => {
    if (!lead) return;
    setMessageText(buildSuggestedWhatsAppMessage(lead, tone));
    setAllowDuplicateOverride(false);
    setContactSavedNotice(null);
    setFollowUpSavedNotice(false);
    setNotesSavedNotice(false);
    setSocialAuditFeedback(null);
    setGmnRefreshFeedback(null);
    setShowWeeklyHours(false);
    setShowQuickContactEdit(false);
    setMeetTitle(`Diagnóstico Digital — ${lead.name}`);
    setWebsiteInput(lead.website || '');
    setInstagramInput(lead.socialLinks.instagram || '');
    setFacebookInput(lead.socialLinks.facebook || '');
    setLinkedinInput(lead.socialLinks.linkedin || '');
    setNotesInput(lead.notes || '');
    setPhoneInput(lead.phone || '');
    setAddressInput(lead.address || '');
    setContactPersonInput(lead.contactPerson || '');
    setEmailInput(lead.email || '');
    setServiceModelInput(lead.serviceModel || 'fisico');
  }, [lead?.id]);

  // Prioritize FAQ arguments matching lead niche
  const sortedArguments = useMemo(() => {
    if (!lead) return argumentsDb;
    const nicheLower = (lead.niche || '').toLowerCase();
    return [...argumentsDb].sort((a, b) => {
      const aMatch =
        a.niche.toLowerCase().includes(nicheLower) || nicheLower.includes(a.niche.toLowerCase());
      const bMatch =
        b.niche.toLowerCase().includes(nicheLower) || nicheLower.includes(b.niche.toLowerCase());
      if (aMatch && !bMatch) return -1;
      if (!aMatch && bMatch) return 1;
      return 0;
    });
  }, [argumentsDb, lead?.niche]);

  // Auto-save notes after short debounce
  useEffect(() => {
    if (!lead) return;
    if (notesInput === (lead.notes || '')) return;

    const timer = setTimeout(() => {
      onUpdateLead(lead.id, (prev) => ({
        ...prev,
        notes: notesInput,
      }));
      setNotesSavedNotice(true);
      setTimeout(() => setNotesSavedNotice(false), 2000);
    }, 450);

    return () => clearTimeout(timer);
  }, [notesInput, lead?.id]);

  if (!lead) return null;

  const duplicateGuard = checkDuplicateContactGuard(lead);
  const waUrl = buildWhatsAppWebUrl(lead.phone, messageText);
  const opStatus = evaluateOperatingStatus(lead);
  const safeWebsite = sanitizeHttpUrl(lead.website);
  const safeMapsUri = sanitizeHttpUrl(lead.googleMapsUri);

  const handleCopy = (text: string, key: string) => {
    navigator.clipboard?.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  const handleToneSwitch = (nextTone: 'consultivo' | 'direto' | 'gmn') => {
    setTone(nextTone);
    setMessageText(buildSuggestedWhatsAppMessage(lead, nextTone));
  };

  const handleSaveDigitalLinks = () => {
    const nextLinks: SocialLinks = {
      instagram: instagramInput.trim() || undefined,
      facebook: facebookInput.trim() || undefined,
      linkedin: linkedinInput.trim() || undefined,
    };
    onUpdateLead(lead.id, (prev) =>
      updateLeadDetails(prev, {
        website: websiteInput.trim() || null,
        socialLinks: nextLinks,
      }),
    );
    setNotesSavedNotice(true);
    setTimeout(() => setNotesSavedNotice(false), 2200);
  };

  const handleSaveQuickContact = (e: React.FormEvent) => {
    e.preventDefault();
    onUpdateLead(lead.id, (prev) =>
      updateLeadDetails(prev, {
        phone: phoneInput,
        address: addressInput,
        contactPerson: contactPersonInput,
        email: emailInput,
        serviceModel: serviceModelInput,
        website: websiteInput.trim() || null,
      }),
    );
    setShowQuickContactEdit(false);
    setContactSavedNotice('Dados cadastrais do contato atualizados com sucesso.');
  };

  const handleRefineWithAi = async () => {
    setIsSuggestingAi(true);
    try {
      const res = await fetch('/api/leads/suggest-message', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ lead, tone }),
      });
      const data = (await res.json()) as { message?: string };
      if (data.message) {
        setMessageText(data.message);
      }
    } finally {
      setIsSuggestingAi(false);
    }
  };

  const handleEnrichSocial = async () => {
    setIsEnrichingSocial(true);
    setSocialAuditFeedback(null);
    try {
      const res = await fetch('/api/leads/enrich-social', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          leadId: lead.id,
          name: lead.name,
          city: lead.city,
          website: websiteInput.trim() || lead.website,
        }),
      });
      const data = (await res.json()) as {
        socialLinks?: SocialLinks;
        websiteFound?: string | null;
        foundCount?: number;
        message?: string;
        error?: string;
      };

      if (!res.ok) {
        setSocialAuditFeedback({
          type: 'error',
          text: data.error || 'Não foi possível auditar as redes sociais agora.',
        });
        return;
      }

      const incomingSocial = data.socialLinks || {};
      const mergedSocial: SocialLinks = {
        instagram: incomingSocial.instagram || instagramInput.trim() || lead.socialLinks.instagram,
        facebook: incomingSocial.facebook || facebookInput.trim() || lead.socialLinks.facebook,
        linkedin: incomingSocial.linkedin || linkedinInput.trim() || lead.socialLinks.linkedin,
      };
      const discoveredWebsite = !lead.website && data.websiteFound ? data.websiteFound : undefined;

      setInstagramInput(mergedSocial.instagram || '');
      setFacebookInput(mergedSocial.facebook || '');
      setLinkedinInput(mergedSocial.linkedin || '');
      if (discoveredWebsite) {
        setWebsiteInput(discoveredWebsite);
      }

      onUpdateLead(lead.id, (prev) =>
        updateLeadDetails(prev, {
          socialLinks: mergedSocial,
          ...(discoveredWebsite ? { website: discoveredWebsite } : {}),
        }),
      );

      setSocialAuditFeedback({
        type: (data.foundCount || 0) > 0 ? 'success' : 'info',
        text:
          data.message ||
          ((data.foundCount || 0) > 0
            ? 'Redes sociais encontradas e salvas no lead!'
            : 'Nenhum perfil público oficial foi localizado automaticamente. Você pode colar manualmente acima.'),
      });
    } catch {
      setSocialAuditFeedback({
        type: 'error',
        text: 'Erro de conexão ao auditar redes sociais.',
      });
    } finally {
      setIsEnrichingSocial(false);
    }
  };

  const handleRefreshGmnDetails = async () => {
    if (!lead.placeId) return;
    setIsRefreshingGmn(true);
    setGmnRefreshFeedback(null);
    try {
      const res = await fetch('/api/places/refresh-lead', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          placeId: lead.placeId,
          niche: lead.niche,
          city: lead.city,
          listId: lead.listId,
        }),
      });
      const data = (await res.json()) as { audit?: Partial<Lead>; error?: string };
      if (!res.ok || !data.audit) {
        setGmnRefreshFeedback(data.error || 'Não foi possível re-auditar a ficha GMN agora.');
        return;
      }

      const fresh = data.audit;
      onUpdateLead(lead.id, (prev) => ({
        ...prev,
        photoCount: fresh.photoCount ?? prev.photoCount,
        hasHours: fresh.hasHours ?? prev.hasHours,
        rating: fresh.rating !== undefined ? fresh.rating : prev.rating,
        reviewCount: fresh.reviewCount ?? prev.reviewCount,
        gmnFreshness: fresh.gmnFreshness ?? prev.gmnFreshness,
        gmnLastReviewDays:
          fresh.gmnLastReviewDays !== undefined ? fresh.gmnLastReviewDays : prev.gmnLastReviewDays,
        gmnLastUpdateLabel: fresh.gmnLastUpdateLabel ?? prev.gmnLastUpdateLabel,
        businessStatus: fresh.businessStatus ?? prev.businessStatus,
        openingHours: fresh.openingHours ?? prev.openingHours,
        utcOffsetMinutes:
          fresh.utcOffsetMinutes !== undefined ? fresh.utcOffsetMinutes : prev.utcOffsetMinutes,
        pureServiceAreaBusiness:
          fresh.pureServiceAreaBusiness !== undefined
            ? fresh.pureServiceAreaBusiness
            : prev.pureServiceAreaBusiness,
        serviceModel: fresh.serviceModel ?? prev.serviceModel,
        website: prev.website || fresh.website || null,
        phone: prev.phone || fresh.phone || '',
      }));
      setGmnRefreshFeedback(
        `Ficha atualizada: ${fresh.photoCount ?? lead.photoCount} foto(s), ${fresh.reviewCount ?? lead.reviewCount} avaliações, ${fresh.gmnLastUpdateLabel ?? lead.gmnLastUpdateLabel}.`,
      );
    } catch {
      setGmnRefreshFeedback('Erro de conexão ao consultar detalhes da ficha no Google.');
    } finally {
      setIsRefreshingGmn(false);
    }
  };

  const handleInsertFaqArgument = (argId: string) => {
    const entry = argumentsDb.find((a) => a.id === argId);
    if (!entry) return;
    const safeLink = sanitizeHttpUrl(entry.sourceLink);
    const snippet = safeLink
      ? `\n\n${entry.summary} (Referência: ${safeLink})`
      : `\n\n${entry.summary}`;
    setMessageText((curr) => `${curr.trim()}${snippet}`);
  };

  const handleSendWhatsAppAndRegister = () => {
    if (duplicateGuard.alreadyContacted && !allowDuplicateOverride) {
      return;
    }

    onUpdateLead(lead.id, (prev) =>
      registerLeadContact(prev, {
        channel: 'whatsapp',
        messagePreview: messageText || 'Abordagem via WhatsApp Web',
        author: currentUserName,
      }),
    );
    setAllowDuplicateOverride(false);
    setContactSavedNotice('Contato via WhatsApp registrado! Lead enviado para o Funil CRM.');
  };

  const handleRegisterManualContact = () => {
    if (duplicateGuard.alreadyContacted && !allowDuplicateOverride) {
      return;
    }

    onUpdateLead(lead.id, (prev) =>
      registerLeadContact(prev, {
        channel: 'ligacao',
        messagePreview: 'Contato comercial registrado manualmente (ligação / abordagem direta).',
        author: currentUserName,
      }),
    );
    setAllowDuplicateOverride(false);
    setContactSavedNotice('Abordagem registrada! Lead enviado para o Funil CRM.');
  };

  const handleQuickFollowUpDays = (days: number) => {
    const d = new Date(Date.now() + days * 86_400_000);
    d.setHours(10, 0, 0, 0);
    setFollowUpDate(d.toISOString().slice(0, 16));
  };

  const handleAddFollowUp = (e: React.FormEvent) => {
    e.preventDefault();
    const dueIso = new Date(followUpDate).toISOString();
    const item: FollowUpItem = {
      id: `fu-${Date.now()}`,
      leadId: lead.id,
      leadName: lead.name,
      phone: lead.phone,
      dueAt: dueIso,
      type: followUpType,
      note: followUpNote.trim() || 'Follow-up programado',
      completed: false,
      createdAt: new Date().toISOString(),
    };

    onUpdateLead(lead.id, (prev) => {
      const moved = prev.stage === 'novo' ? applyLeadStageChange(prev, 'mensagem_enviada') : prev;
      return {
        ...moved,
        followUps: [item, ...moved.followUps],
      };
    });
    setFollowUpSavedNotice(true);
    setTimeout(() => setFollowUpSavedNotice(false), 3000);
  };

  const handleCreateMeet = () => {
    const startIso = new Date(meetDate).toISOString();
    const title = meetTitle.trim() || `Diagnóstico Digital — ${lead.name}`;
    const meetUrl = 'https://meet.google.com/new';
    const calendarEventUrl = generateGoogleCalendarMeetUrl({
      title,
      description: `Apresentação comercial para ${lead.name} (${lead.niche} - ${lead.city}). Serviços foco: ${lead.recommendedServices.join(', ')}.`,
      startIso,
      durationMinutes: 30,
    });

    const session: MeetSession = {
      id: `meet-${Date.now()}`,
      title,
      meetUrl,
      scheduledFor: startIso,
      createdAt: new Date().toISOString(),
      calendarEventUrl,
    };

    onUpdateLead(lead.id, (prev) => {
      const contacted = registerLeadContact(prev, {
        channel: 'meet',
        messagePreview: `Reunião Meet gerada: ${title} (${new Date(startIso).toLocaleString('pt-BR')})`,
        targetStage: prev.stage === 'fechado' ? 'fechado' : 'meet_agendado',
        author: currentUserName,
      });
      return {
        ...contacted,
        meets: [session, ...contacted.meets],
      };
    });
    setContactSavedNotice('Reunião Meet criada! Lead avançado para "Reunião Meet Agendada" no Funil CRM.');
  };

  const handleDownloadIcs = (session: MeetSession) => {
    const ics = buildIcsInvite({
      uid: session.id,
      title: session.title,
      description: `Reunião de diagnóstico comercial com ${lead.name}`,
      meetUrl: session.meetUrl,
      startIso: session.scheduledFor,
    });
    const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `reuniao-${lead.id}.ics`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCloseDrawer = () => {
    if (notesInput !== (lead.notes || '')) {
      onUpdateLead(lead.id, (prev) => ({ ...prev, notes: notesInput }));
    }
    onClose();
  };

  const opToneClass =
    opStatus.state === 'aberto'
      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
      : opStatus.state === 'fechando_em_breve'
        ? 'border-amber-200 bg-amber-50 text-amber-900'
        : opStatus.state === 'fechado_temporariamente' || opStatus.state === 'fechado_permanente'
          ? 'border-red-200 bg-red-50 text-red-900'
          : 'border-slate-200 bg-slate-50 text-slate-700';

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/40 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="drawer-lead-name"
    >
      <div className="flex h-full w-full max-w-2xl flex-col border-l border-slate-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-6 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span>{lead.niche}</span>
              <span aria-hidden="true">·</span>
              <span>{lead.city}</span>
              {lead.rating !== null && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums text-slate-700">
                    Nota {lead.rating.toFixed(1)} ({lead.reviewCount} avaliações · {lead.photoCount} fotos)
                  </span>
                </>
              )}
            </div>
            <h2 id="drawer-lead-name" className="mt-1 truncate text-lg font-bold text-slate-900">
              {lead.name}
            </h2>
          </div>
          <button
            type="button"
            onClick={handleCloseDrawer}
            aria-label="Fechar painel do lead"
            className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 space-y-6 overflow-y-auto px-6 py-5">
          {/* Funnel Stage Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3">
            <div>
              <label htmlFor="drawer-stage-select" className="block text-xs font-semibold text-slate-600">
                Etapa atual no Funil CRM
              </label>
              <p className="text-xs text-slate-500">
                Contatos registrados: <span className="font-mono tabular-nums">{lead.contactCount}x</span>
                {lead.contactPerson && <> · Decisor: <strong>{lead.contactPerson}</strong></>}
              </p>
            </div>
            <select
              id="drawer-stage-select"
              value={lead.stage}
              onChange={(e) => onRequestStageChange(lead.id, e.target.value as FunnelStage)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-900 focus:border-blue-600 focus:outline-none"
            >
              {FUNNEL_STAGES.map((st) => (
                <option key={st.id} value={st.id}>
                  {st.label}
                </option>
              ))}
            </select>
          </div>

          {/* Mandatory Loss Reason Banner */}
          {(lead.stage === 'perdido' || lead.lossReason || lead.mandatoryObs) && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-900">
              <p className="font-bold">
                Motivo de perda: {lead.lossReason || 'Registrado'}
              </p>
              {lead.mandatoryObs && <p className="mt-1 text-red-800">OBS Obrigatória: {lead.mandatoryObs}</p>}
            </div>
          )}

          {/* Live Operating Hours + Physical/Online Status */}
          <section className="space-y-2.5 rounded-lg border border-slate-200 bg-white p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 font-semibold ${opToneClass}`}>
                  <Clock className="h-3.5 w-3.5 shrink-0" />
                  {opStatus.label}
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 font-medium text-slate-700">
                  <Building2 className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                  {getServiceModelLabel(lead.serviceModel)}
                </span>
              </div>

              {lead.openingHours?.weekdayDescriptions && lead.openingHours.weekdayDescriptions.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowWeeklyHours((v) => !v)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline"
                >
                  Horários da semana
                  {showWeeklyHours ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                </button>
              )}
            </div>

            {showWeeklyHours && lead.openingHours?.weekdayDescriptions && (
              <ul className="grid grid-cols-1 gap-1 border-t border-slate-100 pt-2 text-xs text-slate-600 sm:grid-cols-2">
                {lead.openingHours.weekdayDescriptions.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            )}
          </section>

          {/* Contact & Digital Presence Audit */}
          <section className="space-y-3 border-b border-slate-200 pb-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900">Dados de Contato e Diagnóstico Digital</h3>
              <div className="flex items-center gap-2">
                {lead.placeId && (
                  <button
                    type="button"
                    onClick={handleRefreshGmnDetails}
                    disabled={isRefreshingGmn}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                  >
                    {isRefreshingGmn ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <RefreshCw className="h-3 w-3" />
                    )}
                    Re-auditar Ficha GMN
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowQuickContactEdit((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                >
                  <Edit3 className="h-3 w-3" />
                  {showQuickContactEdit ? 'Fechar Edição' : 'Editar Contato'}
                </button>
              </div>
            </div>

            {gmnRefreshFeedback && (
              <p role="status" className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-medium text-blue-900">
                {gmnRefreshFeedback}
              </p>
            )}

            {showQuickContactEdit && (
              <form
                onSubmit={handleSaveQuickContact}
                className="space-y-3 rounded-lg border border-blue-200 bg-blue-50/40 p-3.5 text-xs"
              >
                <p className="font-semibold text-slate-900">
                  Corrigir telefone, endereço, decisor ou modelo de atendimento:
                </p>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div>
                    <label className="block font-medium text-slate-600">Telefone / WhatsApp</label>
                    <input
                      type="text"
                      value={phoneInput}
                      onChange={(e) => setPhoneInput(e.target.value)}
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-600">Responsável / Decisor</label>
                    <input
                      type="text"
                      value={contactPersonInput}
                      onChange={(e) => setContactPersonInput(e.target.value)}
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-600">E-mail</label>
                    <input
                      type="email"
                      value={emailInput}
                      onChange={(e) => setEmailInput(e.target.value)}
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-600">Espaço Físico / Online</label>
                    <select
                      value={serviceModelInput}
                      onChange={(e) => setServiceModelInput(e.target.value as ServiceDeliveryModel)}
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                    >
                      <option value="fisico">Espaço físico</option>
                      <option value="online_ou_domicilio">Sem loja física (online / domicílio)</option>
                      <option value="hibrido">Híbrido</option>
                      <option value="nao_informado">Não confirmado</option>
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block font-medium text-slate-600">Endereço</label>
                    <input
                      type="text"
                      value={addressInput}
                      onChange={(e) => setAddressInput(e.target.value)}
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                    />
                  </div>
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowQuickContactEdit(false)}
                    className="rounded-md border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    className="rounded-md bg-blue-700 px-3 py-1.5 font-semibold text-white hover:bg-blue-800"
                  >
                    Salvar Dados do Contato
                  </button>
                </div>
              </form>
            )}

            <div className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
              <div className="rounded-lg border border-slate-200 p-3">
                <p className="text-xs text-slate-500">Telefone / WhatsApp</p>
                <div className="mt-1 flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 font-mono text-sm font-medium tabular-nums text-slate-900">
                    <Phone className="h-3.5 w-3.5 text-slate-400" />
                    {lead.phone || 'Não informado'}
                  </span>
                  {lead.phone && (
                    <button
                      type="button"
                      onClick={() => handleCopy(lead.phone, 'phone')}
                      className="text-xs font-medium text-blue-700 hover:underline"
                    >
                      {copiedKey === 'phone' ? 'Copiado' : 'Copiar'}
                    </button>
                  )}
                </div>
              </div>

              <div className="rounded-lg border border-slate-200 p-3">
                <p className="text-xs text-slate-500">Site Institucional (inserir ou corrigir)</p>
                <div className="mt-1 flex items-center gap-1.5">
                  <input
                    id="lead-website-input"
                    type="text"
                    aria-label="Site institucional do lead"
                    value={websiteInput}
                    onChange={(e) => setWebsiteInput(e.target.value)}
                    placeholder="https://empresa.com.br"
                    className="w-full rounded-md border border-slate-300 px-2 py-1 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleSaveDigitalLinks}
                    className="rounded-md bg-slate-900 px-2.5 py-1 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
                  >
                    Salvar
                  </button>
                </div>
                {safeWebsite && (
                  <a
                    href={safeWebsite}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline"
                  >
                    <Globe className="h-3 w-3 shrink-0" />
                    <span className="truncate">{safeWebsite.replace(/^https?:\/\//, '')}</span>
                    <ExternalLink className="h-3 w-3 shrink-0" />
                  </a>
                )}
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 p-3 text-sm">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-1">
                  <p className="flex items-center gap-1.5 text-xs text-slate-600">
                    <MapPin className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                    {lead.address}
                  </p>
                  <p className="text-xs text-slate-600">
                    Ficha GMN: <strong className="text-slate-900">{lead.gmnLastUpdateLabel}</strong>
                  </p>
                  <p className="text-xs text-blue-800">
                    Serviços recomendados: <strong>{lead.recommendedServices.join(' · ')}</strong>
                  </p>
                </div>
                {safeMapsUri && (
                  <a
                    href={safeMapsUri}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                  >
                    Ver Ficha GMN
                    <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </div>
            </div>

            {/* Social Audit & Editing */}
            <div className="space-y-2.5 rounded-lg border border-slate-200 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold text-slate-700">Redes Sociais (Auditoria IA ou Manual)</p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleSaveDigitalLinks}
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                  >
                    Salvar Links
                  </button>
                  <button
                    type="button"
                    onClick={handleEnrichSocial}
                    disabled={isEnrichingSocial}
                    className="inline-flex items-center gap-1.5 rounded-md bg-blue-700 px-3 py-1 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-60 whitespace-nowrap shrink-0"
                  >
                    {isEnrichingSocial ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Search className="h-3.5 w-3.5" />
                    )}
                    {isEnrichingSocial ? 'Auditando...' : 'Auditar Redes (IA)'}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <div>
                  <label htmlFor="lead-instagram-input" className="block text-[11px] font-medium text-slate-500">
                    Instagram
                  </label>
                  <input
                    id="lead-instagram-input"
                    type="text"
                    value={instagramInput}
                    onChange={(e) => setInstagramInput(e.target.value)}
                    onBlur={handleSaveDigitalLinks}
                    placeholder="https://instagram.com/..."
                    className="mt-0.5 w-full rounded-md border border-slate-300 px-2 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="lead-facebook-input" className="block text-[11px] font-medium text-slate-500">
                    Facebook
                  </label>
                  <input
                    id="lead-facebook-input"
                    type="text"
                    value={facebookInput}
                    onChange={(e) => setFacebookInput(e.target.value)}
                    onBlur={handleSaveDigitalLinks}
                    placeholder="https://facebook.com/..."
                    className="mt-0.5 w-full rounded-md border border-slate-300 px-2 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="lead-linkedin-input" className="block text-[11px] font-medium text-slate-500">
                    LinkedIn
                  </label>
                  <input
                    id="lead-linkedin-input"
                    type="text"
                    value={linkedinInput}
                    onChange={(e) => setLinkedinInput(e.target.value)}
                    onBlur={handleSaveDigitalLinks}
                    placeholder="https://linkedin.com/..."
                    className="mt-0.5 w-full rounded-md border border-slate-300 px-2 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>
              </div>

              {socialAuditFeedback && (
                <p
                  role={socialAuditFeedback.type === 'error' ? 'alert' : 'status'}
                  className={`rounded-md border px-2.5 py-2 text-xs font-medium ${
                    socialAuditFeedback.type === 'error'
                      ? 'border-red-200 bg-red-50 text-red-800'
                      : socialAuditFeedback.type === 'success'
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                        : 'border-slate-200 bg-slate-50 text-slate-700'
                  }`}
                >
                  {socialAuditFeedback.text}
                </p>
              )}
            </div>
          </section>

          {/* WhatsApp Web Outreach + FAQ Arguments + Anti-Duplication Guard */}
          <section className="space-y-3 border-b border-slate-200 pb-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900">Abordagem no WhatsApp Web</h3>
              <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
                {(['consultivo', 'direto', 'gmn'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => handleToneSwitch(t)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      tone === t ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {t === 'consultivo' ? 'Consultivo' : t === 'direto' ? 'Direto' : 'Foco GMN'}
                  </button>
                ))}
              </div>
            </div>

            {duplicateGuard.alreadyContacted && (
              <div
                role="status"
                className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900"
              >
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                  <div className="space-y-1.5">
                    <p className="font-semibold">{duplicateGuard.warningMessage}</p>
                    <label className="flex cursor-pointer items-center gap-2 font-medium">
                      <input
                        type="checkbox"
                        checked={allowDuplicateOverride}
                        onChange={(e) => setAllowDuplicateOverride(e.target.checked)}
                        className="h-3.5 w-3.5 rounded border-amber-400 text-amber-700"
                      />
                      <span>Confirmar que desejo enviar uma nova mensagem de acompanhamento</span>
                    </label>
                  </div>
                </div>
              </div>
            )}

            {sortedArguments.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                <BookOpen className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                <label htmlFor="faq-argument-select" className="text-xs font-medium text-slate-700">
                  Inserir argumento do FAQ:
                </label>
                <select
                  id="faq-argument-select"
                  defaultValue=""
                  onChange={(e) => {
                    if (e.target.value) {
                      handleInsertFaqArgument(e.target.value);
                      e.target.value = '';
                    }
                  }}
                  className="min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-800"
                >
                  <option value="">Selecionar contra-argumento aprovado...</option>
                  {sortedArguments.map((arg) => (
                    <option key={arg.id} value={arg.id}>
                      [{arg.niche}] {arg.head}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label htmlFor="whatsapp-message-box" className="text-xs font-medium text-slate-600">
                  Mensagem sugerida (editável)
                </label>
                <button
                  type="button"
                  onClick={handleRefineWithAi}
                  disabled={isSuggestingAi}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:underline disabled:opacity-60"
                >
                  {isSuggestingAi ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  Personalizar com IA
                </button>
              </div>
              <textarea
                id="whatsapp-message-box"
                rows={4}
                value={messageText}
                onChange={(e) => setMessageText(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white p-3 text-sm leading-relaxed text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {lead.whatsappNormalized && (!duplicateGuard.alreadyContacted || allowDuplicateOverride) ? (
                <a
                  href={waUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={handleSendWhatsAppAndRegister}
                  className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-800 whitespace-nowrap shrink-0"
                >
                  <MessageSquare className="h-4 w-4" />
                  {duplicateGuard.alreadyContacted
                    ? 'Enviar Acompanhamento no WhatsApp Web'
                    : 'Abrir WhatsApp Web e Enviar pro CRM'}
                </a>
              ) : (
                <button
                  type="button"
                  disabled
                  className="inline-flex cursor-not-allowed items-center gap-2 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white opacity-50 whitespace-nowrap shrink-0"
                >
                  <MessageSquare className="h-4 w-4" />
                  {duplicateGuard.alreadyContacted
                    ? 'Enviar Acompanhamento no WhatsApp Web'
                    : 'Abrir WhatsApp Web e Enviar pro CRM'}
                </button>
              )}

              <button
                type="button"
                onClick={handleRegisterManualContact}
                disabled={duplicateGuard.alreadyContacted && !allowDuplicateOverride}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-900 bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <PhoneCall className="h-3.5 w-3.5" />
                Registrar Contato (Ligação / Manual)
              </button>

              <button
                type="button"
                onClick={() => handleCopy(messageText, 'msg')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                {copiedKey === 'msg' ? <Check className="h-3.5 w-3.5 text-emerald-700" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedKey === 'msg' ? 'Copiado' : 'Copiar texto'}
              </button>
            </div>

            {contactSavedNotice && (
              <div
                role="status"
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-900"
              >
                <span>{contactSavedNotice}</span>
                {onOpenFunnel && (
                  <button
                    type="button"
                    onClick={() => {
                      handleCloseDrawer();
                      onOpenFunnel();
                    }}
                    className="inline-flex items-center gap-1 font-semibold text-emerald-800 underline hover:text-emerald-950 whitespace-nowrap shrink-0"
                  >
                    Ver no Funil CRM
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            )}
          </section>

          {/* Google Meet Generator */}
          <section className="space-y-3 border-b border-slate-200 pb-5">
            <h3 className="text-sm font-semibold text-slate-900">Gerar Reunião Google Meet</h3>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="meet-title-input" className="block text-xs font-medium text-slate-600">
                  Título da reunião
                </label>
                <input
                  id="meet-title-input"
                  type="text"
                  value={meetTitle}
                  onChange={(e) => setMeetTitle(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="meet-date-input" className="block text-xs font-medium text-slate-600">
                  Data e horário
                </label>
                <input
                  id="meet-date-input"
                  type="datetime-local"
                  value={meetDate}
                  onChange={(e) => setMeetDate(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>
            </div>

            <button
              type="button"
              onClick={handleCreateMeet}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-800 whitespace-nowrap shrink-0"
            >
              <Video className="h-4 w-4" />
              Gerar Reunião Meet e Avançar Funil
            </button>

            {lead.meets.length > 0 && (
              <div className="space-y-2 pt-1">
                {lead.meets.map((session) => (
                  <div
                    key={session.id}
                    className="flex flex-col gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div>
                      <p className="text-xs font-semibold text-slate-900">{session.title}</p>
                      <p className="font-mono text-xs tabular-nums text-slate-500">
                        {new Date(session.scheduledFor).toLocaleString('pt-BR')}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <a
                        href={session.meetUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                      >
                        Abrir Meet
                        <ExternalLink className="h-3 w-3" />
                      </a>
                      <a
                        href={session.calendarEventUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                      >
                        Google Agenda
                      </a>
                      <button
                        type="button"
                        onClick={() => handleDownloadIcs(session)}
                        className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                      >
                        .ICS
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Automated Follow-Up Scheduler */}
          <section className="space-y-3 border-b border-slate-200 pb-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900">Agendar Lembrete de Follow-up</h3>
              <div className="flex items-center gap-1.5">
                {[2, 5, 7].map((days) => (
                  <button
                    key={days}
                    type="button"
                    onClick={() => handleQuickFollowUpDays(days)}
                    className="rounded border border-slate-200 bg-slate-50 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                  >
                    +{days} dias
                  </button>
                ))}
              </div>
            </div>

            <form onSubmit={handleAddFollowUp} className="space-y-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="fu-date-input" className="block text-xs font-medium text-slate-600">
                    Data e hora do lembrete
                  </label>
                  <input
                    id="fu-date-input"
                    type="datetime-local"
                    value={followUpDate}
                    onChange={(e) => setFollowUpDate(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                    required
                  />
                </div>
                <div>
                  <label htmlFor="fu-type-select" className="block text-xs font-medium text-slate-600">
                    Ação do follow-up
                  </label>
                  <select
                    id="fu-type-select"
                    value={followUpType}
                    onChange={(e) => setFollowUpType(e.target.value as FollowUpItem['type'])}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                  >
                    <option value="whatsapp">WhatsApp</option>
                    <option value="ligacao">Ligação</option>
                    <option value="meet">Confirmar Meet</option>
                    <option value="proposta">Enviar Proposta</option>
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="fu-note-input" className="block text-xs font-medium text-slate-600">
                  Observação do lembrete
                </label>
                <input
                  id="fu-note-input"
                  type="text"
                  value={followUpNote}
                  onChange={(e) => setFollowUpNote(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="submit"
                  className="inline-flex items-center gap-2 rounded-lg border border-slate-900 bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  <CalendarPlus className="h-4 w-4" />
                  Agendar Lembrete
                </button>
                {followUpSavedNotice && (
                  <span role="status" className="text-xs font-medium text-emerald-700">
                    Lembrete agendado na agenda de Follow-ups
                  </span>
                )}
              </div>
            </form>

            {lead.followUps.length > 0 && (
              <ul className="space-y-1.5 pt-1">
                {lead.followUps.map((fu) => (
                  <li
                    key={fu.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <span className="font-mono tabular-nums text-slate-700">
                        {new Date(fu.dueAt).toLocaleString('pt-BR', {
                          day: '2-digit',
                          month: '2-digit',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                      <span className="mx-1.5 text-slate-300" aria-hidden="true">·</span>
                      <span className={fu.completed ? 'line-through text-slate-400' : 'text-slate-700'}>
                        {fu.note}
                      </span>
                    </div>
                    <span className="font-medium text-slate-500 shrink-0">
                      {fu.completed ? 'Concluído' : 'Pendente'}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* Notes & Contact History */}
          <section className="space-y-3">
            <div>
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="lead-notes-textarea" className="block text-sm font-semibold text-slate-900">
                  Anotações Comerciais
                </label>
                {notesSavedNotice && (
                  <span role="status" className="text-xs font-medium text-emerald-700">
                    Alterações salvas automaticamente
                  </span>
                )}
              </div>
              <textarea
                id="lead-notes-textarea"
                rows={2}
                value={notesInput}
                onChange={(e) => setNotesInput(e.target.value)}
                placeholder="Registre objeções, nome do decisor ou orçamento estimado..."
                className="mt-1.5 w-full rounded-lg border border-slate-300 p-2.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>

            <div>
              <h3 className="text-sm font-semibold text-slate-900">Histórico de Interações</h3>
              {lead.contactHistory.length === 0 ? (
                <p className="mt-1 text-xs text-slate-500">Nenhuma abordagem registrada ainda.</p>
              ) : (
                <ul className="mt-2 space-y-2">
                  {lead.contactHistory.map((log) => (
                    <li key={log.id} className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
                      <div className="flex items-center justify-between text-slate-500">
                        <span className="font-semibold uppercase text-slate-700">
                          {log.channel}
                          {log.author ? ` · ${log.author}` : ''}
                        </span>
                        <span className="font-mono tabular-nums">
                          {new Date(log.createdAt).toLocaleString('pt-BR')}
                        </span>
                      </div>
                      <p className="mt-1 text-slate-700">{log.messagePreview}</p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
