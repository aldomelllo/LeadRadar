import React, { useMemo, useState } from 'react';
import { Calendar, MessageSquare, Phone, Video } from 'lucide-react';
import type { FunnelStage, Lead } from '../types/lead';
import { FUNNEL_STAGES } from '../utils/leadAudit';
import { isLeadInCrmFunnel } from '../utils/crmState';

interface FunnelKanbanViewProps {
  leads: Lead[];
  onSelectLead: (lead: Lead) => void;
  onStageChange: (leadId: string, nextStage: FunnelStage) => void;
}

export const FunnelKanbanView: React.FC<FunnelKanbanViewProps> = ({
  leads,
  onSelectLead,
  onStageChange,
}) => {
  const [includeUncontacted, setIncludeUncontacted] = useState(false);

  const crmLeads = useMemo(() => leads.filter((l) => isLeadInCrmFunnel(l)), [leads]);
  const uncontactedCount = leads.length - crmLeads.length;

  const visibleStages = useMemo(
    () => (includeUncontacted ? FUNNEL_STAGES : FUNNEL_STAGES.filter((s) => s.id !== 'novo')),
    [includeUncontacted],
  );

  const displayedLeads = includeUncontacted ? leads : crmLeads;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Funil Comercial Anti-Duplicidade</h2>
          <p className="text-xs text-slate-500">
            Todo lead abordado via WhatsApp, ligação, Meet ou follow-up entra automaticamente aqui para controle até o fechamento.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center rounded-lg bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => setIncludeUncontacted(false)}
              className={`rounded-md px-3 py-1 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                !includeUncontacted
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Em Controle no CRM ({crmLeads.length})
            </button>
            <button
              type="button"
              onClick={() => setIncludeUncontacted(true)}
              className={`rounded-md px-3 py-1 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                includeUncontacted
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Incluir Não Abordados ({uncontactedCount})
            </button>
          </div>
        </div>
      </div>

      <div className="flex gap-4 overflow-x-auto pb-4">
        {visibleStages.map((stage) => {
          const columnLeads = displayedLeads.filter((l) => l.stage === stage.id);

          return (
            <section
              key={stage.id}
              aria-label={`Etapa ${stage.label}`}
              className="flex w-[290px] shrink-0 flex-col rounded-xl border border-slate-200 bg-slate-100/70"
            >
              <div className="rounded-t-xl border-b border-slate-200 bg-white px-4 py-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-slate-900">{stage.label}</h3>
                  <span className="font-mono text-xs font-semibold tabular-nums text-slate-600">
                    {columnLeads.length}
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-slate-500">{stage.description}</p>
              </div>

              <div className="flex flex-1 flex-col gap-2.5 p-3">
                {columnLeads.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-slate-300 px-3 py-6 text-center text-xs text-slate-400">
                    Nenhum lead nesta etapa
                  </div>
                ) : (
                  columnLeads.map((lead) => {
                    const pendingFollowUp = lead.followUps.find((f) => !f.completed);
                    const hasMeet = lead.meets.length > 0;

                    return (
                      <article
                        key={lead.id}
                        className="rounded-lg border border-slate-200 bg-white p-3.5 transition-colors hover:border-slate-300"
                      >
                        <button
                          type="button"
                          onClick={() => onSelectLead(lead)}
                          className="text-left text-sm font-semibold text-slate-900 hover:text-blue-700"
                        >
                          {lead.name}
                        </button>
                        <p className="mt-0.5 text-xs text-slate-500">
                          {lead.niche} · {lead.city}
                        </p>

                        {lead.phone && (
                          <p className="mt-2 flex items-center gap-1.5 font-mono text-xs tabular-nums text-slate-700">
                            <Phone className="h-3 w-3 text-slate-400" />
                            {lead.phone}
                          </p>
                        )}

                        <div className="mt-2 flex items-center justify-between gap-2 text-xs">
                          <span className="truncate font-medium text-blue-700">
                            {lead.recommendedServices.slice(0, 2).join(' · ')}
                          </span>
                          {lead.contactCount > 0 && (
                            <span className="font-mono text-[11px] tabular-nums text-slate-500 shrink-0">
                              {lead.contactCount}x
                            </span>
                          )}
                        </div>

                        {(pendingFollowUp || hasMeet) && (
                          <div className="mt-2 space-y-1 border-t border-slate-100 pt-2 text-xs text-slate-600">
                            {pendingFollowUp && (
                              <p className="flex items-center gap-1.5 text-amber-700">
                                <Calendar className="h-3 w-3 shrink-0" />
                                <span>
                                  Follow-up:{' '}
                                  {new Date(pendingFollowUp.dueAt).toLocaleDateString('pt-BR', {
                                    day: '2-digit',
                                    month: '2-digit',
                                  })}
                                </span>
                              </p>
                            )}
                            {hasMeet && (
                              <p className="flex items-center gap-1.5 text-emerald-700">
                                <Video className="h-3 w-3 shrink-0" />
                                <span>Meet gerado</span>
                              </p>
                            )}
                          </div>
                        )}

                        <div className="mt-3 flex items-center justify-between gap-2 border-t border-slate-100 pt-2.5">
                          <select
                            aria-label={`Mover ${lead.name} no funil`}
                            value={lead.stage}
                            onChange={(e) => onStageChange(lead.id, e.target.value as FunnelStage)}
                            className="max-w-[155px] truncate rounded border border-slate-200 bg-slate-50 px-2 py-1 text-xs text-slate-700 focus:border-blue-600 focus:outline-none"
                          >
                            {FUNNEL_STAGES.map((st) => (
                              <option key={st.id} value={st.id}>
                                {st.shortLabel}
                              </option>
                            ))}
                          </select>

                          <button
                            type="button"
                            onClick={() => onSelectLead(lead)}
                            aria-label={`Gerir ${lead.name}`}
                            className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100 hover:text-slate-900"
                          >
                            <MessageSquare className="h-3.5 w-3.5" />
                            Abrir
                          </button>
                        </div>
                      </article>
                    );
                  })
                )}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
};
