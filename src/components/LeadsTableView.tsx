import React from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Clock,
  ExternalLink,
  Globe,
  MessageSquare,
  Phone,
  Share2,
} from 'lucide-react';
import type { FunnelStage, Lead } from '../types/lead';
import {
  FUNNEL_STAGES,
  evaluateOperatingStatus,
  getServiceModelLabel,
  sanitizeHttpUrl,
} from '../utils/leadAudit';
import { isLeadInCrmFunnel } from '../utils/crmState';

interface LeadsTableViewProps {
  leads: Lead[];
  selectedLeadId: string | null;
  onSelectLead: (lead: Lead) => void;
  onStageChange: (leadId: string, nextStage: FunnelStage) => void;
}

const stageLabelMap: Record<FunnelStage, string> = FUNNEL_STAGES.reduce(
  (acc, item) => {
    acc[item.id] = item.label;
    return acc;
  },
  {} as Record<FunnelStage, string>,
);

function renderWebsiteSignal(lead: Lead) {
  if (lead.websiteStatus === 'sem_site') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red-700 whitespace-nowrap">
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
        Sem site
      </span>
    );
  }
  if (lead.websiteStatus === 'apenas_rede_social') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700 whitespace-nowrap">
        <Share2 className="h-3.5 w-3.5 shrink-0" />
        Só rede social
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 whitespace-nowrap">
      <Globe className="h-3.5 w-3.5 shrink-0" />
      Site próprio
    </span>
  );
}

function renderSocialSignal(lead: Lead) {
  if (lead.socialStatus === 'ativo') {
    return <span className="text-xs font-medium text-emerald-700 whitespace-nowrap">Redes ativas</span>;
  }
  if (lead.socialStatus === 'parcial') {
    return <span className="text-xs font-medium text-amber-700 whitespace-nowrap">1 rede vinculada</span>;
  }
  if (lead.socialStatus === 'ausente') {
    return <span className="text-xs font-medium text-red-700 whitespace-nowrap">Sem redes sociais</span>;
  }
  return <span className="text-xs text-slate-500 whitespace-nowrap">Redes não auditadas</span>;
}

function renderGmnSignal(lead: Lead) {
  if (lead.gmnFreshness === 'atualizada') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 whitespace-nowrap">
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
        GMN atualizado ({lead.photoCount} fotos)
      </span>
    );
  }
  if (lead.gmnFreshness === 'moderada') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 whitespace-nowrap">
        <Clock className="h-3.5 w-3.5 shrink-0" />
        GMN moderado ({lead.photoCount} fotos)
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-xs font-medium text-red-700 whitespace-nowrap">
      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
      GMN desatualizado ({lead.photoCount} fotos)
    </span>
  );
}

function renderOperatingBadge(lead: Lead) {
  const status = evaluateOperatingStatus(lead);
  const colorClass =
    status.state === 'aberto'
      ? 'text-emerald-700'
      : status.state === 'fechando_em_breve'
        ? 'text-amber-700'
        : status.state === 'fechado_temporariamente' || status.state === 'fechado_permanente'
          ? 'text-red-700'
          : 'text-slate-500';

  return (
    <span className={`inline-flex items-center gap-1 text-xs font-medium ${colorClass}`}>
      <Clock className="h-3 w-3 shrink-0" />
      {status.label}
    </span>
  );
}

export const LeadsTableView: React.FC<LeadsTableViewProps> = ({
  leads,
  selectedLeadId,
  onSelectLead,
  onStageChange,
}) => {
  if (leads.length === 0) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white px-6 py-14 text-center">
        <p className="text-base font-semibold text-slate-900">Nenhum lead encontrado para os filtros aplicados</p>
        <p className="mt-1 text-sm text-slate-500">
          Ajuste os filtros de nicho, cidade, horário ou necessidade digital, ou faça uma nova coleta no Google Meu Negócio.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* Mobile Card List (avoids horizontal scroll at 390px) */}
      <div className="space-y-3 md:hidden">
        {leads.map((lead) => {
          const alreadyContacted = isLeadInCrmFunnel(lead);
          return (
            <article
              key={lead.id}
              className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <button
                    type="button"
                    onClick={() => onSelectLead(lead)}
                    className="text-left text-sm font-semibold text-slate-900 hover:text-blue-700"
                  >
                    {lead.name}
                  </button>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {lead.segment} · {lead.city}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onSelectLead(lead)}
                  aria-label={`Abrir atendimento de ${lead.name}`}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 whitespace-nowrap shrink-0"
                >
                  <MessageSquare className="h-3.5 w-3.5" />
                  {alreadyContacted ? 'Gerir' : 'Abordar'}
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                {renderOperatingBadge(lead)}
                <span className="text-slate-300" aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1 text-slate-600">
                  <Building2 className="h-3 w-3 text-slate-400" />
                  {getServiceModelLabel(lead.serviceModel)}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                {renderWebsiteSignal(lead)}
                <span className="text-slate-300" aria-hidden="true">·</span>
                {renderSocialSignal(lead)}
                <span className="text-slate-300" aria-hidden="true">·</span>
                {renderGmnSignal(lead)}
              </div>

              {lead.stage === 'perdido' && (lead.lossReason || lead.mandatoryObs) && (
                <p className="rounded border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs text-red-900">
                  <strong>{lead.lossReason || 'Perdido'}:</strong> {lead.mandatoryObs}
                </p>
              )}

              <div className="flex items-center justify-between gap-2 border-t border-slate-100 pt-2.5">
                <span className="font-mono text-xs tabular-nums text-slate-700">
                  {lead.phone || 'Sem telefone'}
                </span>
                <select
                  aria-label={`Alterar etapa de ${lead.name}`}
                  value={lead.stage}
                  onChange={(e) => onStageChange(lead.id, e.target.value as FunnelStage)}
                  className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-800"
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

      {/* Desktop High-Density Data Grid */}
      <div className="hidden overflow-hidden rounded-xl border border-slate-200 bg-white md:block">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-600">
                <th className="px-4 py-3">Empresa e Horário</th>
                <th className="px-4 py-3">Contato e Endereço</th>
                <th className="px-4 py-3">Presença Digital e GMN</th>
                <th className="px-4 py-3">Serviços para Vender</th>
                <th className="px-4 py-3">Etapa do Funil</th>
                <th className="px-4 py-3 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-sm">
              {leads.map((lead) => {
                const isSelected = selectedLeadId === lead.id;
                const alreadyContacted = isLeadInCrmFunnel(lead);
                const safeWebsite = sanitizeHttpUrl(lead.website);
                const safeMapsUri = sanitizeHttpUrl(lead.googleMapsUri);

                return (
                  <tr
                    key={lead.id}
                    className={`transition-colors hover:bg-slate-50 ${isSelected ? 'bg-blue-50/50' : ''}`}
                  >
                    <td className="px-4 py-3.5 align-top">
                      <div className="max-w-[260px] space-y-1">
                        <button
                          type="button"
                          onClick={() => onSelectLead(lead)}
                          className="text-left font-semibold text-slate-900 hover:text-blue-700"
                        >
                          {lead.name}
                        </button>
                        <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                          <span>{lead.segment}</span>
                          <span aria-hidden="true">·</span>
                          <span>{lead.city}</span>
                          {lead.rating !== null && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums text-slate-700">
                                {lead.rating.toFixed(1)} ({lead.reviewCount})
                              </span>
                            </>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 pt-0.5">
                          {renderOperatingBadge(lead)}
                        </div>
                        <p className="inline-flex items-center gap-1 text-[11px] text-slate-500">
                          <Building2 className="h-3 w-3 shrink-0 text-slate-400" />
                          {getServiceModelLabel(lead.serviceModel)}
                        </p>
                      </div>
                    </td>

                    <td className="px-4 py-3.5 align-top">
                      <div className="max-w-[230px] space-y-1">
                        <div className="flex items-center gap-1.5 font-mono text-xs tabular-nums text-slate-800">
                          <Phone className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                          <span>{lead.phone || 'Sem telefone'}</span>
                        </div>
                        <p className="truncate text-xs text-slate-500" title={lead.address}>
                          {lead.address}
                        </p>
                        <div className="flex items-center gap-2 text-xs">
                          {safeWebsite && (
                            <a
                              href={safeWebsite}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-blue-700 hover:underline"
                            >
                              Abrir site
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                          {safeMapsUri && (
                            <a
                              href={safeMapsUri}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-slate-600 hover:text-slate-900 hover:underline"
                            >
                              Ficha GMN
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                        </div>
                      </div>
                    </td>

                    <td className="px-4 py-3.5 align-top">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          {renderWebsiteSignal(lead)}
                          <span className="text-slate-300" aria-hidden="true">
                            ·
                          </span>
                          {renderSocialSignal(lead)}
                        </div>
                        <div>{renderGmnSignal(lead)}</div>
                        <p className="text-xs text-slate-500">{lead.gmnLastUpdateLabel}</p>
                      </div>
                    </td>

                    <td className="px-4 py-3.5 align-top">
                      <p className="max-w-[195px] text-xs font-medium leading-relaxed text-slate-800">
                        {lead.recommendedServices.join(' · ')}
                      </p>
                    </td>

                    <td className="px-4 py-3.5 align-top">
                      <div className="space-y-1">
                        <select
                          aria-label={`Alterar etapa de ${lead.name}`}
                          value={lead.stage}
                          onChange={(e) => onStageChange(lead.id, e.target.value as FunnelStage)}
                          className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 focus:border-blue-600 focus:outline-none"
                        >
                          {FUNNEL_STAGES.map((st) => (
                            <option key={st.id} value={st.id}>
                              {st.label}
                            </option>
                          ))}
                        </select>
                        {lead.stage === 'perdido' && (lead.lossReason || lead.mandatoryObs) ? (
                          <p className="max-w-[210px] text-xs text-red-700" title={lead.mandatoryObs}>
                            <strong>{lead.lossReason}:</strong> {lead.mandatoryObs}
                          </p>
                        ) : (
                          <p className="text-xs text-slate-500">
                            {alreadyContacted ? (
                              <span className="font-medium text-amber-700">
                                No Funil CRM ({Math.max(1, lead.contactCount)}x) — Evitar duplicidade
                              </span>
                            ) : (
                              <span>Pronto para abordagem ({stageLabelMap[lead.stage]})</span>
                            )}
                          </p>
                        )}
                      </div>
                    </td>

                    <td className="px-4 py-3.5 text-right align-top">
                      <button
                        type="button"
                        onClick={() => onSelectLead(lead)}
                        aria-label={`Abrir atendimento de ${lead.name}`}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 transition-colors hover:border-slate-900 hover:bg-slate-900 hover:text-white whitespace-nowrap shrink-0"
                      >
                        <MessageSquare className="h-3.5 w-3.5" />
                        {alreadyContacted ? 'Gerir' : 'Abordar'}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
