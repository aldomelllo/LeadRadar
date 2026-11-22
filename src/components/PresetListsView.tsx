import React, { useState } from 'react';
import { Download, FolderOpen, Plus, Trash2 } from 'lucide-react';
import type { Lead, LeadList } from '../types/lead';
import { leadsToCsv } from '../utils/leadAudit';
import { isLeadInCrmFunnel } from '../utils/crmState';

interface PresetListsViewProps {
  lists: LeadList[];
  leads: Lead[];
  canProspect?: boolean;
  canDeleteLists?: boolean;
  canExport?: boolean;
  onOpenListInProspector: (listId: string) => void;
  onOpenNewProspecting: () => void;
  onDeleteList: (listId: string, options: { removeContactedLeads: boolean }) => void;
}

export const PresetListsView: React.FC<PresetListsViewProps> = ({
  lists,
  leads,
  canProspect = true,
  canDeleteLists = true,
  canExport = true,
  onOpenListInProspector,
  onOpenNewProspecting,
  onDeleteList,
}) => {
  const [confirmingListId, setConfirmingListId] = useState<string | null>(null);
  const [removeContactedLeads, setRemoveContactedLeads] = useState(false);

  const handleDownloadCsv = (list: LeadList, listLeads: Lead[]) => {
    const csv = leadsToCsv(listLeads);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${list.id}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleStartDelete = (listId: string) => {
    setConfirmingListId(listId);
    setRemoveContactedLeads(false);
  };

  const handleConfirmDelete = (listId: string) => {
    onDeleteList(listId, { removeContactedLeads });
    setConfirmingListId(null);
    setRemoveContactedLeads(false);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Listas de Prospecção por Nicho e Cidade</h2>
          <p className="mt-0.5 text-sm text-slate-500">
            Gerencie bases pré-prontas e listas coletadas no Google Meu Negócio. Ao excluir uma lista, contatos já no Funil CRM permanecem protegidos por padrão.
          </p>
        </div>

        {canProspect && (
          <button
            type="button"
            onClick={onOpenNewProspecting}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 whitespace-nowrap shrink-0"
          >
            <Plus className="h-4 w-4" />
            Gerar Nova Lista GMN
          </button>
        )}
      </div>

      {lists.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white px-6 py-14 text-center">
          <p className="text-base font-semibold text-slate-900">Nenhuma lista ativa no momento</p>
          <p className="mt-1 text-sm text-slate-500">
            Crie uma nova lista buscando empresas por nicho e cidade no Google Meu Negócio.
          </p>
          {canProspect && (
            <button
              type="button"
              onClick={onOpenNewProspecting}
              className="mt-4 inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800"
            >
              <Plus className="h-4 w-4" />
              Nova Coleta GMN
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {lists.map((list) => {
            const listLeads = leads.filter((l) => l.listId === list.id);
            const noSiteCount = listLeads.filter((l) => l.websiteStatus !== 'proprio').length;
            const outdatedGmnCount = listLeads.filter(
              (l) => l.gmnFreshness === 'desatualizada' || l.gmnFreshness === 'sem_atividade',
            ).length;
            const contactedCount = listLeads.filter((l) => isLeadInCrmFunnel(l)).length;
            const uncontactedCount = listLeads.length - contactedCount;
            const isConfirming = confirmingListId === list.id;

            return (
              <article
                key={list.id}
                className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5"
              >
                <div>
                  <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                    <span>{list.source === 'google_places' ? 'Coleta Google Meu Negócio' : 'Lista Pré-Pronta'}</span>
                    <span className="font-mono tabular-nums">
                      {new Date(list.createdAt).toLocaleDateString('pt-BR')}
                    </span>
                  </div>
                  <h3 className="mt-1.5 text-base font-semibold text-slate-900">{list.name}</h3>
                  <p className="mt-1 text-sm text-slate-600">{list.description}</p>

                  <dl className="mt-4 grid grid-cols-4 gap-3 border-t border-slate-100 pt-4">
                    <div>
                      <dt className="text-xs text-slate-500">Leads</dt>
                      <dd className="mt-0.5 font-mono text-base font-semibold tabular-nums text-slate-900">
                        {listLeads.length}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-slate-500">Sem site</dt>
                      <dd className="mt-0.5 font-mono text-base font-semibold tabular-nums text-red-700">
                        {noSiteCount}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-slate-500">GMN parado</dt>
                      <dd className="mt-0.5 font-mono text-base font-semibold tabular-nums text-amber-700">
                        {outdatedGmnCount}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-slate-500">No CRM</dt>
                      <dd className="mt-0.5 font-mono text-base font-semibold tabular-nums text-emerald-700">
                        {contactedCount}
                      </dd>
                    </div>
                  </dl>
                </div>

                {isConfirming ? (
                  <div
                    role="alert"
                    className="mt-5 space-y-3 rounded-lg border border-red-200 bg-red-50/70 p-3.5 text-xs"
                  >
                    <p className="font-semibold text-red-900">
                      Excluir a lista &ldquo;{list.name}&rdquo;?
                    </p>
                    <p className="text-red-800">
                      {uncontactedCount > 0
                        ? `${uncontactedCount} lead(s) não abordado(s) serão removidos.`
                        : 'Esta lista será removida da sua base.'}{' '}
                      {contactedCount > 0 && !removeContactedLeads
                        ? `${contactedCount} lead(s) já no Funil CRM continuarão salvos.`
                        : null}
                    </p>
                    {contactedCount > 0 && (
                      <label className="flex cursor-pointer items-center gap-2 font-medium text-red-900">
                        <input
                          type="checkbox"
                          checked={removeContactedLeads}
                          onChange={(e) => setRemoveContactedLeads(e.target.checked)}
                          className="h-3.5 w-3.5 rounded border-red-300 text-red-700"
                        />
                        <span>Também excluir os {contactedCount} lead(s) já no Funil CRM</span>
                      </label>
                    )}
                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      <button
                        type="button"
                        onClick={() => handleConfirmDelete(list.id)}
                        className="inline-flex items-center gap-1.5 rounded-md bg-red-700 px-3 py-1.5 font-semibold text-white hover:bg-red-800 whitespace-nowrap shrink-0"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Confirmar exclusão
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmingListId(null)}
                        className="rounded-md border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                      >
                        Cancelar
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onOpenListInProspector(list.id)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
                      >
                        <FolderOpen className="h-3.5 w-3.5" />
                        Abrir Lista ({listLeads.length})
                      </button>
                      {canExport && (
                        <button
                          type="button"
                          onClick={() => handleDownloadCsv(list, listLeads)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                        >
                          <Download className="h-3.5 w-3.5" />
                          Exportar CSV
                        </button>
                      )}
                    </div>

                    {canDeleteLists && (
                      <button
                        type="button"
                        onClick={() => handleStartDelete(list.id)}
                        aria-label={`Excluir lista ${list.name}`}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-white px-3 py-2 text-xs font-medium text-red-700 transition-colors hover:bg-red-50 whitespace-nowrap shrink-0"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Excluir
                      </button>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
