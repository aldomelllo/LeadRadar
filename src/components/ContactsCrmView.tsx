import React, { useMemo, useState } from 'react';
import {
  Building2,
  Clock,
  Edit3,
  ExternalLink,
  Globe,
  Mail,
  MapPin,
  MessageSquare,
  Phone,
  Plus,
  Search,
  User,
  X,
} from 'lucide-react';
import type { FunnelStage, Lead, LeadList, ServiceDeliveryModel } from '../types/lead';
import {
  FUNNEL_STAGES,
  LOSS_REASON_OPTIONS,
  evaluateOperatingStatus,
  getServiceModelLabel,
  sanitizeHttpUrl,
} from '../utils/leadAudit';
import { updateLeadDetails } from '../utils/crmState';

interface ContactsCrmViewProps {
  leads: Lead[];
  lists: LeadList[];
  onSelectLead: (lead: Lead) => void;
  onUpdateLead: (leadId: string, updater: (prev: Lead) => Lead) => void;
  onRequestStageChange: (leadId: string, nextStage: FunnelStage) => void;
  onCreateManualLead: (lead: Lead) => void;
}

interface EditFormState {
  name: string;
  contactPerson: string;
  email: string;
  phone: string;
  website: string;
  address: string;
  city: string;
  niche: string;
  segment: string;
  instagram: string;
  facebook: string;
  linkedin: string;
  serviceModel: ServiceDeliveryModel;
  lossReason: string;
  mandatoryObs: string;
  notes: string;
}

function leadToForm(lead: Lead): EditFormState {
  return {
    name: lead.name,
    contactPerson: lead.contactPerson || '',
    email: lead.email || '',
    phone: lead.phone || '',
    website: lead.website || '',
    address: lead.address || '',
    city: lead.city || '',
    niche: lead.niche || '',
    segment: lead.segment || '',
    instagram: lead.socialLinks.instagram || '',
    facebook: lead.socialLinks.facebook || '',
    linkedin: lead.socialLinks.linkedin || '',
    serviceModel: lead.serviceModel || 'fisico',
    lossReason: lead.lossReason || '',
    mandatoryObs: lead.mandatoryObs || '',
    notes: lead.notes || '',
  };
}

const EMPTY_FORM: EditFormState = {
  name: '',
  contactPerson: '',
  email: '',
  phone: '',
  website: '',
  address: '',
  city: '',
  niche: '',
  segment: '',
  instagram: '',
  facebook: '',
  linkedin: '',
  serviceModel: 'fisico',
  lossReason: '',
  mandatoryObs: '',
  notes: '',
};

export const ContactsCrmView: React.FC<ContactsCrmViewProps> = ({
  leads,
  lists,
  onSelectLead,
  onUpdateLead,
  onRequestStageChange,
  onCreateManualLead,
}) => {
  const [search, setSearch] = useState('');
  const [stageFilter, setStageFilter] = useState<string>('todas');
  const [listFilter, setListFilter] = useState<string>('todas');
  const [lossReasonFilter, setLossReasonFilter] = useState<string>('todos');
  const [hoursFilter, setHoursFilter] = useState<string>('todos');
  const [modelFilter, setModelFilter] = useState<string>('todos');

  const [editingLeadId, setEditingLeadId] = useState<string | null>(null);
  const [isCreatingManual, setIsCreatingManual] = useState(false);
  const [form, setForm] = useState<EditFormState>(EMPTY_FORM);
  const [manualListId, setManualListId] = useState<string>(lists[0]?.id || 'manual-crm');
  const [formError, setFormError] = useState<string | null>(null);

  const filteredContacts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return leads.filter((lead) => {
      if (stageFilter !== 'todas' && lead.stage !== stageFilter) return false;
      if (listFilter !== 'todas' && lead.listId !== listFilter) return false;
      if (lossReasonFilter === 'com_obs' && !lead.mandatoryObs && !lead.lossReason) return false;
      if (
        lossReasonFilter !== 'todos' &&
        lossReasonFilter !== 'com_obs' &&
        lead.lossReason !== lossReasonFilter
      ) {
        return false;
      }

      if (modelFilter !== 'todos' && (lead.serviceModel || 'nao_informado') !== modelFilter) {
        return false;
      }

      if (hoursFilter !== 'todos') {
        const op = evaluateOperatingStatus(lead);
        if (op.state !== hoursFilter) return false;
      }

      if (q) {
        const hay = [
          lead.name,
          lead.contactPerson || '',
          lead.email || '',
          lead.phone,
          lead.website || '',
          lead.address,
          lead.city,
          lead.niche,
          lead.lossReason || '',
          lead.mandatoryObs || '',
          lead.notes || '',
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }

      return true;
    });
  }, [leads, search, stageFilter, listFilter, lossReasonFilter, hoursFilter, modelFilter]);

  const openEditModal = (lead: Lead) => {
    setIsCreatingManual(false);
    setEditingLeadId(lead.id);
    setForm(leadToForm(lead));
    setFormError(null);
  };

  const openCreateModal = () => {
    setEditingLeadId(null);
    setIsCreatingManual(true);
    setForm({
      ...EMPTY_FORM,
      niche: lists[0]?.niche || 'Serviços Locais',
      city: lists[0]?.city || '',
    });
    setManualListId(lists[0]?.id || 'manual-crm');
    setFormError(null);
  };

  const closeModal = () => {
    setEditingLeadId(null);
    setIsCreatingManual(false);
    setFormError(null);
  };

  const handleSaveForm = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) {
      setFormError('Informe o nome da empresa.');
      return;
    }

    if (isCreatingManual) {
      const now = new Date().toISOString();
      const baseLead: Lead = {
        id: `lead-manual-${Date.now()}`,
        listId: manualListId,
        name: form.name.trim(),
        niche: form.niche.trim() || 'Cadastro Manual',
        segment: form.segment.trim() || form.niche.trim() || 'Empresa Local',
        city: form.city.trim() || 'Não informada',
        address: form.address.trim() || 'Endereço não informado',
        phone: form.phone.trim(),
        whatsappNormalized: '',
        contactPerson: form.contactPerson.trim() || undefined,
        email: form.email.trim() || undefined,
        website: null,
        websiteStatus: 'sem_site',
        socialLinks: {},
        socialStatus: 'nao_verificado',
        gmnFreshness: 'moderada',
        gmnLastReviewDays: null,
        gmnLastUpdateLabel: 'Cadastro manual no CRM',
        rating: null,
        reviewCount: 0,
        photoCount: 0,
        hasHours: false,
        googleMapsUri: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
          `${form.name.trim()} ${form.city.trim()}`,
        )}`,
        businessStatus: 'OPERATIONAL',
        serviceModel: form.serviceModel,
        recommendedServices: [],
        stage: 'novo',
        contactCount: 0,
        lastContactedAt: null,
        contactHistory: [],
        followUps: [],
        meets: [],
        lossReason: form.lossReason.trim() || undefined,
        mandatoryObs: form.mandatoryObs.trim() || undefined,
        notes: form.notes.trim(),
        assignedRep: 'Equipe Comercial',
        source: 'manual',
        createdAt: now,
      };

      const hydrated = updateLeadDetails(baseLead, {
        phone: form.phone,
        website: form.website || null,
        socialLinks: {
          instagram: form.instagram.trim() || undefined,
          facebook: form.facebook.trim() || undefined,
          linkedin: form.linkedin.trim() || undefined,
        },
        serviceModel: form.serviceModel,
      });

      onCreateManualLead(hydrated);
      closeModal();
      return;
    }

    if (editingLeadId) {
      onUpdateLead(editingLeadId, (prev) =>
        updateLeadDetails(prev, {
          name: form.name,
          contactPerson: form.contactPerson,
          email: form.email,
          phone: form.phone,
          website: form.website || null,
          address: form.address,
          city: form.city,
          niche: form.niche,
          segment: form.segment,
          socialLinks: {
            instagram: form.instagram.trim() || undefined,
            facebook: form.facebook.trim() || undefined,
            linkedin: form.linkedin.trim() || undefined,
          },
          serviceModel: form.serviceModel,
          lossReason: form.lossReason,
          mandatoryObs: form.mandatoryObs,
          notes: form.notes,
        }),
      );
      closeModal();
    }
  };

  const hoursBadgeClass = (state: ReturnType<typeof evaluateOperatingStatus>['state']) => {
    if (state === 'aberto') return 'text-emerald-700 bg-emerald-50 border-emerald-200';
    if (state === 'fechando_em_breve') return 'text-amber-800 bg-amber-50 border-amber-200';
    if (state === 'fechado_temporariamente' || state === 'fechado_permanente') {
      return 'text-red-800 bg-red-50 border-red-200';
    }
    return 'text-slate-600 bg-slate-50 border-slate-200';
  };

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              Diretório de Contatos (CRM Editável)
            </h2>
            <p className="text-xs text-slate-500">
              Corrija telefones incorretos da ficha GMN, cadastre sites descobertos por fora, redes sociais, decisor e filtre motivos de perda (OBS).
            </p>
          </div>
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            Novo Contato Manual
          </button>
        </div>

        <div className="grid grid-cols-1 gap-2.5 md:grid-cols-12">
          <div className="relative md:col-span-4">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              type="search"
              aria-label="Buscar contato por nome, telefone, site, decisor ou OBS"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar nome, telefone, site, decisor ou OBS..."
              className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
            />
          </div>

          <select
            aria-label="Filtrar contatos por etapa"
            value={stageFilter}
            onChange={(e) => setStageFilter(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-800 md:col-span-2"
          >
            <option value="todas">Todas etapas</option>
            {FUNNEL_STAGES.map((st) => (
              <option key={st.id} value={st.id}>
                {st.label}
              </option>
            ))}
          </select>

          <select
            aria-label="Filtrar por motivo de perda / OBS"
            value={lossReasonFilter}
            onChange={(e) => setLossReasonFilter(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-800 md:col-span-2"
          >
            <option value="todos">Todos motivos/OBS</option>
            <option value="com_obs">Somente com OBS de perda</option>
            {LOSS_REASON_OPTIONS.map((opt) => (
              <option key={opt} value={opt}>
                {opt}
              </option>
            ))}
          </select>

          <select
            aria-label="Filtrar por horário agora"
            value={hoursFilter}
            onChange={(e) => setHoursFilter(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-800 md:col-span-2"
          >
            <option value="todos">Qualquer horário</option>
            <option value="aberto">Aberto agora</option>
            <option value="fechando_em_breve">Perto de fechar</option>
            <option value="fechado">Fechado agora</option>
            <option value="fechado_temporariamente">Fechado temporariamente</option>
          </select>

          <select
            aria-label="Filtrar por espaço físico ou online"
            value={modelFilter}
            onChange={(e) => setModelFilter(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-800 md:col-span-2"
          >
            <option value="todos">Físico ou Online</option>
            <option value="fisico">Espaço físico</option>
            <option value="online_ou_domicilio">Online / Domicílio</option>
            <option value="hibrido">Híbrido</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5 text-xs text-slate-500">
          <span>
            Exibindo <strong className="font-mono text-slate-900">{filteredContacts.length}</strong> de{' '}
            <strong className="font-mono text-slate-900">{leads.length}</strong> contatos
          </span>
          <select
            aria-label="Filtrar por lista"
            value={listFilter}
            onChange={(e) => setListFilter(e.target.value)}
            className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-slate-700"
          >
            <option value="todas">Todas as listas ({lists.length})</option>
            {lists.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </div>
      </section>

      {/* Contacts List */}
      {filteredContacts.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white px-6 py-12 text-center">
          <p className="text-sm font-semibold text-slate-900">Nenhum contato encontrado com esses filtros</p>
          <p className="mt-1 text-xs text-slate-500">
            Limpe os filtros ou clique em "Novo Contato Manual" para cadastrar uma empresa diretamente.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {filteredContacts.map((lead) => {
            const opStatus = evaluateOperatingStatus(lead);
            const safeWebsite = sanitizeHttpUrl(lead.website);
            return (
              <article
                key={lead.id}
                className="flex flex-col justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4"
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={() => onSelectLead(lead)}
                        className="text-left text-sm font-bold text-slate-900 hover:text-blue-700"
                      >
                        {lead.name}
                      </button>
                      <p className="mt-0.5 text-xs text-slate-500">
                        {lead.niche} · {lead.city}
                      </p>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => openEditModal(lead)}
                        aria-label={`Editar cadastro de ${lead.name}`}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                        Editar
                      </button>
                      <button
                        type="button"
                        onClick={() => onSelectLead(lead)}
                        className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                      >
                        <MessageSquare className="h-3.5 w-3.5" />
                        Abordar
                      </button>
                    </div>
                  </div>

                  {/* Live Hours & Physical/Online Metrics */}
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span
                      className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-medium ${hoursBadgeClass(
                        opStatus.state,
                      )}`}
                    >
                      <Clock className="h-3 w-3 shrink-0" />
                      {opStatus.label}
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-slate-700">
                      <Building2 className="h-3 w-3 shrink-0 text-slate-400" />
                      {getServiceModelLabel(lead.serviceModel)}
                    </span>
                  </div>

                  {/* Contact Fields */}
                  <div className="grid grid-cols-1 gap-1.5 text-xs text-slate-700 sm:grid-cols-2">
                    <p className="flex items-center gap-1.5 font-mono tabular-nums">
                      <Phone className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                      <span>{lead.phone || 'Sem telefone'}</span>
                    </p>
                    <p className="flex items-center gap-1.5 truncate">
                      <Globe className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                      {safeWebsite ? (
                        <a
                          href={safeWebsite}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 truncate font-medium text-blue-700 hover:underline"
                        >
                          <span className="truncate">{safeWebsite.replace(/^https?:\/\//, '')}</span>
                          <ExternalLink className="h-3 w-3 shrink-0" />
                        </a>
                      ) : (
                        <span className="text-red-700">Sem site cadastrado</span>
                      )}
                    </p>
                    {lead.contactPerson && (
                      <p className="flex items-center gap-1.5 truncate">
                        <User className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                        <span className="truncate">{lead.contactPerson}</span>
                      </p>
                    )}
                    {lead.email && (
                      <p className="flex items-center gap-1.5 truncate">
                        <Mail className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                        <span className="truncate">{lead.email}</span>
                      </p>
                    )}
                    <p className="flex items-center gap-1.5 truncate sm:col-span-2 text-slate-500">
                      <MapPin className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                      <span className="truncate">{lead.address}</span>
                    </p>
                  </div>

                  {(lead.lossReason || lead.mandatoryObs) && (
                    <div className="rounded-lg border border-red-200 bg-red-50/70 px-3 py-2 text-xs text-red-900">
                      <p className="font-semibold">
                        Motivo de perda: {lead.lossReason || 'Registrado'}
                      </p>
                      {lead.mandatoryObs && <p className="mt-0.5 text-red-800">OBS: {lead.mandatoryObs}</p>}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5 text-xs">
                  <span className="text-slate-500">
                    {lead.websiteStatus === 'proprio' ? 'Site próprio' : 'Sem site próprio'} ·{' '}
                    {lead.photoCount} fotos GMN
                  </span>
                  <select
                    aria-label={`Etapa de ${lead.name}`}
                    value={lead.stage}
                    onChange={(e) => onRequestStageChange(lead.id, e.target.value as FunnelStage)}
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-800"
                  >
                    {FUNNEL_STAGES.map((st) => (
                      <option key={st.id} value={st.id}>
                        {st.label}
                      </option>
                    ))}
                  </select>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Edit / Create Contact Modal */}
      {(editingLeadId || isCreatingManual) && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="contact-editor-title"
        >
          <div className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <div>
                <h3 id="contact-editor-title" className="text-base font-bold text-slate-900">
                  {isCreatingManual ? 'Cadastrar Novo Contato Manual' : 'Editar Cadastro do Contato'}
                </h3>
                <p className="text-xs text-slate-500">
                  Ao alterar telefone, site ou redes sociais, o diagnóstico e WhatsApp são atualizados automaticamente.
                </p>
              </div>
              <button
                type="button"
                onClick={closeModal}
                aria-label="Fechar editor de contato"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveForm} className="flex-1 space-y-4 overflow-y-auto p-5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label htmlFor="edit-name" className="block text-xs font-semibold text-slate-700">
                    Nome da empresa *
                  </label>
                  <input
                    id="edit-name"
                    type="text"
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                    required
                  />
                </div>

                <div>
                  <label htmlFor="edit-phone" className="block text-xs font-semibold text-slate-700">
                    Telefone / WhatsApp (corrigir se errado no GMN)
                  </label>
                  <input
                    id="edit-phone"
                    type="text"
                    value={form.phone}
                    onChange={(e) => setForm({ ...form, phone: e.target.value })}
                    placeholder="(11) 99999-8888"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="edit-website" className="block text-xs font-semibold text-slate-700">
                    Site Institucional (encontrado no GMN ou por fora)
                  </label>
                  <input
                    id="edit-website"
                    type="text"
                    value={form.website}
                    onChange={(e) => setForm({ ...form, website: e.target.value })}
                    placeholder="https://empresa.com.br"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="edit-contact-person" className="block text-xs font-semibold text-slate-700">
                    Responsável / Decisor
                  </label>
                  <input
                    id="edit-contact-person"
                    type="text"
                    value={form.contactPerson}
                    onChange={(e) => setForm({ ...form, contactPerson: e.target.value })}
                    placeholder="Ex.: Dra. Ana Paula / Gerente Comercial"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="edit-email" className="block text-xs font-semibold text-slate-700">
                    E-mail comercial
                  </label>
                  <input
                    id="edit-email"
                    type="email"
                    value={form.email}
                    onChange={(e) => setForm({ ...form, email: e.target.value })}
                    placeholder="contato@empresa.com.br"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label htmlFor="edit-address" className="block text-xs font-semibold text-slate-700">
                    Endereço completo
                  </label>
                  <input
                    id="edit-address"
                    type="text"
                    value={form.address}
                    onChange={(e) => setForm({ ...form, address: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="edit-city" className="block text-xs font-semibold text-slate-700">
                    Cidade / UF
                  </label>
                  <input
                    id="edit-city"
                    type="text"
                    value={form.city}
                    onChange={(e) => setForm({ ...form, city: e.target.value })}
                    placeholder="Curitiba, PR"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="edit-service-model" className="block text-xs font-semibold text-slate-700">
                    Espaço físico ou atendimento online?
                  </label>
                  <select
                    id="edit-service-model"
                    value={form.serviceModel}
                    onChange={(e) => setForm({ ...form, serviceModel: e.target.value as ServiceDeliveryModel })}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  >
                    <option value="fisico">Espaço físico</option>
                    <option value="online_ou_domicilio">Sem loja física (online / domicílio)</option>
                      <option value="hibrido">Híbrido (físico + online)</option>
                      <option value="nao_informado">Não confirmado</option>
                    </select>
                </div>

                <div>
                  <label htmlFor="edit-niche" className="block text-xs font-semibold text-slate-700">
                    Nicho
                  </label>
                  <input
                    id="edit-niche"
                    type="text"
                    value={form.niche}
                    onChange={(e) => setForm({ ...form, niche: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="edit-segment" className="block text-xs font-semibold text-slate-700">
                    Segmento
                  </label>
                  <input
                    id="edit-segment"
                    type="text"
                    value={form.segment}
                    onChange={(e) => setForm({ ...form, segment: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>

                {isCreatingManual && lists.length > 0 && (
                  <div className="sm:col-span-2">
                    <label htmlFor="edit-list" className="block text-xs font-semibold text-slate-700">
                      Vincular à lista
                    </label>
                    <select
                      id="edit-list"
                      value={manualListId}
                      onChange={(e) => setManualListId(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                    >
                      {lists.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div>
                  <label htmlFor="edit-instagram" className="block text-xs font-semibold text-slate-700">
                    Instagram
                  </label>
                  <input
                    id="edit-instagram"
                    type="text"
                    value={form.instagram}
                    onChange={(e) => setForm({ ...form, instagram: e.target.value })}
                    placeholder="https://instagram.com/..."
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="edit-facebook" className="block text-xs font-semibold text-slate-700">
                    Facebook
                  </label>
                  <input
                    id="edit-facebook"
                    type="text"
                    value={form.facebook}
                    onChange={(e) => setForm({ ...form, facebook: e.target.value })}
                    placeholder="https://facebook.com/..."
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label htmlFor="edit-linkedin" className="block text-xs font-semibold text-slate-700">
                    LinkedIn
                  </label>
                  <input
                    id="edit-linkedin"
                    type="text"
                    value={form.linkedin}
                    onChange={(e) => setForm({ ...form, linkedin: e.target.value })}
                    placeholder="https://linkedin.com/company/..."
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="edit-loss-reason" className="block text-xs font-semibold text-slate-700">
                    Motivo de perda (se aplicável)
                  </label>
                  <select
                    id="edit-loss-reason"
                    value={form.lossReason}
                    onChange={(e) => setForm({ ...form, lossReason: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                  >
                    <option value="">Nenhum</option>
                    {LOSS_REASON_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="edit-mandatory-obs" className="block text-xs font-semibold text-slate-700">
                    OBS de perda / filtro
                  </label>
                  <input
                    id="edit-mandatory-obs"
                    type="text"
                    value={form.mandatoryObs}
                    onChange={(e) => setForm({ ...form, mandatoryObs: e.target.value })}
                    placeholder="Resumo do motivo da perda ou objeção principal..."
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label htmlFor="edit-notes" className="block text-xs font-semibold text-slate-700">
                    Anotações gerais
                  </label>
                  <textarea
                    id="edit-notes"
                    rows={2}
                    value={form.notes}
                    onChange={(e) => setForm({ ...form, notes: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>
              </div>

              {formError && (
                <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-800">
                  {formError}
                </p>
              )}

              <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-3">
                <button
                  type="button"
                  onClick={closeModal}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800"
                >
                  Salvar Alterações
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
