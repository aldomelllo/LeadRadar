import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Download,
  FileSpreadsheet,
  FileText,
  Lock,
  Upload,
} from 'lucide-react';
import type { ArgumentEntry, Lead, LeadList } from '../types/lead';
import { FUNNEL_STAGES, LOSS_REASON_OPTIONS, leadsToCsv } from '../utils/leadAudit';
import { argumentsToCsv, isLeadInCrmFunnel, type CrmPersistedState } from '../utils/crmState';

interface ReportsExportViewProps {
  crmState: CrmPersistedState;
  lists: LeadList[];
  leads: Lead[];
  argumentsDb: ArgumentEntry[];
  canExportBackup?: boolean;
  onSelectLead: (lead: Lead) => void;
  onImportBackup: (backupJson: string, mode: 'merge' | 'replace') => { ok: boolean; message: string };
}

function triggerDownload(content: string, filename: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export const ReportsExportView: React.FC<ReportsExportViewProps> = ({
  crmState,
  lists,
  leads,
  argumentsDb,
  canExportBackup = true,
  onSelectLead,
  onImportBackup,
}) => {
  const [selectedExportListId, setSelectedExportListId] = useState<string>(lists[0]?.id || 'todas');
  const [lossFilter, setLossFilter] = useState<string>('todos');
  const [importMode, setImportMode] = useState<'merge' | 'replace'>('merge');
  const [importFeedback, setImportFeedback] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const dateStamp = new Date().toISOString().slice(0, 10);

  const lostLeads = useMemo(
    () => leads.filter((l) => l.stage === 'perdido' || Boolean(l.lossReason) || Boolean(l.mandatoryObs)),
    [leads],
  );

  const filteredLostLeads = useMemo(() => {
    if (lossFilter === 'todos') return lostLeads;
    return lostLeads.filter((l) => l.lossReason === lossFilter);
  }, [lostLeads, lossFilter]);

  const lossBreakdown = useMemo(() => {
    const counts = new Map<string, number>();
    for (const lead of lostLeads) {
      const key = lead.lossReason || 'Sem categoria';
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
  }, [lostLeads]);

  const funnelBreakdown = useMemo(() => {
    return FUNNEL_STAGES.map((st) => ({
      ...st,
      count: leads.filter((l) => l.stage === st.id).length,
    }));
  }, [leads]);

  const handleExportAllLeads = () => {
    triggerDownload(leadsToCsv(leads), `leadradar-base-completa-${dateStamp}.csv`, 'text/csv;charset=utf-8;');
  };

  const handleExportCrmFunnel = () => {
    const crmLeads = leads.filter((l) => isLeadInCrmFunnel(l));
    triggerDownload(leadsToCsv(crmLeads), `leadradar-funil-crm-${dateStamp}.csv`, 'text/csv;charset=utf-8;');
  };

  const handleExportLostLeads = () => {
    triggerDownload(
      leadsToCsv(filteredLostLeads),
      `leadradar-perdidos-obs-${dateStamp}.csv`,
      'text/csv;charset=utf-8;',
    );
  };

  const handleExportSelectedList = () => {
    const subset =
      selectedExportListId === 'todas'
        ? leads
        : leads.filter((l) => l.listId === selectedExportListId);
    const listName =
      lists.find((l) => l.id === selectedExportListId)?.name.replace(/[^a-z0-9]+/gi, '-').toLowerCase() ||
      'lista';
    triggerDownload(leadsToCsv(subset), `leadradar-${listName}-${dateStamp}.csv`, 'text/csv;charset=utf-8;');
  };

  const handleExportArguments = () => {
    triggerDownload(
      argumentsToCsv(argumentsDb),
      `leadradar-base-argumentos-${dateStamp}.csv`,
      'text/csv;charset=utf-8;',
    );
  };

  const handleExportJsonBackup = () => {
    const payload = JSON.stringify(crmState, null, 2);
    triggerDownload(
      payload,
      `leadradar-backup-completo-${dateStamp}.json`,
      'application/json;charset=utf-8;',
    );
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const result = onImportBackup(text, importMode);
      setImportFeedback(result.message);
    } catch {
      setImportFeedback('Arquivo JSON inválido. Selecione um backup exportado pelo LeadRadar GMN.');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  return (
    <div className="space-y-5">
      {/* Export Center */}
      {canExportBackup ? (
      <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
        <div>
          <h2 className="text-sm font-bold text-slate-900">Central de Exportação de Relatórios e Bases</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Exporte planilhas CSV prontas para Excel/Google Sheets incluindo site, telefones corrigidos, horários, OBS de perda e base de argumentos.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
          <div className="flex flex-col justify-between gap-3 rounded-lg border border-slate-200 p-4">
            <div>
              <p className="text-xs font-bold text-slate-900">Base Completa de Leads (.CSV)</p>
              <p className="mt-1 text-xs text-slate-500">
                Todos os <strong className="font-mono text-slate-800">{leads.length}</strong> contatos com diagnóstico digital, horário e anotações.
              </p>
            </div>
            <button
              type="button"
              onClick={handleExportAllLeads}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              Baixar Base Completa
            </button>
          </div>

          <div className="flex flex-col justify-between gap-3 rounded-lg border border-slate-200 p-4">
            <div>
              <p className="text-xs font-bold text-slate-900">Relatório de Perdidos + OBS (.CSV)</p>
              <p className="mt-1 text-xs text-slate-500">
                <strong className="font-mono text-red-700">{lostLeads.length}</strong> prospect(s) perdido(s) com motivo categorizado e OBS obrigatória.
              </p>
            </div>
            <button
              type="button"
              onClick={handleExportLostLeads}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs font-semibold text-red-800 hover:bg-red-100"
            >
              <Download className="h-3.5 w-3.5" />
              Exportar Perdidos e OBS
            </button>
          </div>

          <div className="flex flex-col justify-between gap-3 rounded-lg border border-slate-200 p-4">
            <div>
              <p className="text-xs font-bold text-slate-900">Relatório Funil CRM Ativo (.CSV)</p>
              <p className="mt-1 text-xs text-slate-500">
                Apenas empresas já abordadas ou em negociação/fechamento.
              </p>
            </div>
            <button
              type="button"
              onClick={handleExportCrmFunnel}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5" />
              Exportar Funil CRM
            </button>
          </div>

          <div className="flex flex-col justify-between gap-3 rounded-lg border border-slate-200 p-4">
            <div className="space-y-2">
              <p className="text-xs font-bold text-slate-900">Exportar por Lista (.CSV)</p>
              <select
                aria-label="Selecionar lista para exportar"
                value={selectedExportListId}
                onChange={(e) => setSelectedExportListId(e.target.value)}
                className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
              >
                <option value="todas">Todas as listas</option>
                {lists.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              onClick={handleExportSelectedList}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5" />
              Baixar CSV da Lista
            </button>
          </div>

          <div className="flex flex-col justify-between gap-3 rounded-lg border border-slate-200 p-4">
            <div>
              <p className="text-xs font-bold text-slate-900">Base de Argumentos / FAQ (.CSV)</p>
              <p className="mt-1 text-xs text-slate-500">
                <strong className="font-mono text-slate-800">{argumentsDb.length}</strong> argumento(s) por nicho com head, resumo e links.
              </p>
            </div>
            <button
              type="button"
              onClick={handleExportArguments}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
            >
              <FileText className="h-3.5 w-3.5" />
              Exportar Base FAQ
            </button>
          </div>

          <div className="flex flex-col justify-between gap-3 rounded-lg border border-blue-200 bg-blue-50/40 p-4">
            <div>
              <p className="text-xs font-bold text-blue-950">Backup Completo de Segurança (.JSON)</p>
              <p className="mt-1 text-xs text-blue-900/80">
                Salve um snapshot completo (listas, contatos, histórico, OBS e FAQ) para restaurar em qualquer máquina sem perder nada.
              </p>
            </div>
            <button
              type="button"
              onClick={handleExportJsonBackup}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-700 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-800"
            >
              <Download className="h-3.5 w-3.5" />
              Baixar Backup .JSON
            </button>
          </div>
        </div>

        {/* Restore Backup Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3.5">
          <div className="space-y-0.5">
            <p className="text-xs font-semibold text-slate-800">Restaurar / Mesclar Backup (.JSON)</p>
            <p className="text-xs text-slate-500">
              Por padrão, o modo "Mesclar" adiciona registros novos sem apagar o que você já preencheu.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Modo de importação do backup"
              value={importMode}
              onChange={(e) => setImportMode(e.target.value as 'merge' | 'replace')}
              className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
            >
              <option value="merge">Mesclar sem perder dados</option>
              <option value="replace">Substituir base atual</option>
            </select>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              onChange={handleFileChange}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100"
            >
              <Upload className="h-3.5 w-3.5" />
              Importar JSON
            </button>
          </div>
        </div>

        {importFeedback && (
          <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-900">
            {importFeedback}
          </p>
        )}
      </section>
      ) : (
        <section className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white p-4 text-xs text-slate-600">
          <Lock className="h-4 w-4 shrink-0 text-slate-400" />
          <p>
            A exportação de planilhas CSV e o backup/restauração JSON estão restritos pelo Administrador para o seu perfil. Você ainda pode consultar os gráficos do funil e a auditoria de perdas abaixo.
          </p>
        </section>
      )}

      {/* Funnel Distribution + Loss Analysis */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <section className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-5">
          <h3 className="text-sm font-bold text-slate-900">Distribuição do Funil</h3>
          <dl className="mt-3 space-y-2.5">
            {funnelBreakdown.map((item) => {
              const pct = leads.length > 0 ? Math.round((item.count / leads.length) * 100) : 0;
              return (
                <div key={item.id} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <dt className="font-medium text-slate-700">{item.label}</dt>
                    <dd className="font-mono font-semibold tabular-nums text-slate-900">
                      {item.count} ({pct}%)
                    </dd>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                    <div
                      className={`h-full rounded-full ${
                        item.id === 'fechado'
                          ? 'bg-emerald-600'
                          : item.id === 'perdido'
                            ? 'bg-red-600'
                            : 'bg-slate-800'
                      }`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </dl>
        </section>

        <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Auditoria de Leads Perdidos e OBS ({filteredLostLeads.length})
              </h3>
              <p className="text-xs text-slate-500">
                Filtre por categoria para identificar gargalos de venda e reforçar sua base de argumentos.
              </p>
            </div>
            <select
              aria-label="Filtrar leads perdidos por motivo"
              value={lossFilter}
              onChange={(e) => setLossFilter(e.target.value)}
              className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
            >
              <option value="todos">Todos os motivos ({lostLeads.length})</option>
              {LOSS_REASON_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          </div>

          {lossBreakdown.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {lossBreakdown.map(([reason, count]) => (
                <button
                  key={reason}
                  type="button"
                  onClick={() => setLossFilter(lossFilter === reason ? 'todos' : reason)}
                  className={`rounded-md border px-2.5 py-1 text-xs font-medium ${
                    lossFilter === reason
                      ? 'border-red-700 bg-red-700 text-white'
                      : 'border-red-200 bg-red-50 text-red-900 hover:bg-red-100'
                  }`}
                >
                  {reason}: <span className="font-mono font-bold">{count}</span>
                </button>
              ))}
            </div>
          )}

          {filteredLostLeads.length === 0 ? (
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-8 text-center text-xs text-slate-500">
              Nenhum lead marcado como perdido neste filtro. Quando mover um lead para "Perdido", a OBS obrigatória aparecerá aqui.
            </div>
          ) : (
            <ul className="max-h-72 space-y-2 overflow-y-auto pr-1">
              {filteredLostLeads.map((lead) => (
                <li
                  key={lead.id}
                  className="flex flex-col gap-1 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => onSelectLead(lead)}
                      className="font-semibold text-slate-900 hover:text-blue-700"
                    >
                      {lead.name} ({lead.niche})
                    </button>
                    <span className="inline-flex items-center gap-1 font-semibold text-red-700">
                      <AlertTriangle className="h-3 w-3" />
                      {lead.lossReason || 'Perdido'}
                    </span>
                  </div>
                  <p className="text-slate-700">
                    <strong>OBS:</strong> {lead.mandatoryObs || 'Sem observação registrada'}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
};
