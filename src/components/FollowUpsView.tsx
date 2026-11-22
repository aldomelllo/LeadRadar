import React, { useMemo, useState } from 'react';
import { Bell, CalendarClock, Check, ExternalLink, MessageSquare, RotateCw } from 'lucide-react';
import type { FollowUpItem, Lead } from '../types/lead';
import { buildWhatsAppWebUrl } from '../utils/leadAudit';

interface FollowUpsViewProps {
  leads: Lead[];
  onSelectLead: (lead: Lead) => void;
  onToggleFollowUp: (leadId: string, followUpId: string) => void;
  onSnoozeFollowUp: (leadId: string, followUpId: string, addDays: number) => void;
}

const typeLabel: Record<FollowUpItem['type'], string> = {
  whatsapp: 'WhatsApp',
  ligacao: 'Ligação',
  meet: 'Reunião Meet',
  proposta: 'Enviar Proposta',
};

export const FollowUpsView: React.FC<FollowUpsViewProps> = ({
  leads,
  onSelectLead,
  onToggleFollowUp,
  onSnoozeFollowUp,
}) => {
  const [notifStatus, setNotifStatus] = useState<string>(() => {
    if (typeof window !== 'undefined' && 'Notification' in window) {
      return window.Notification.permission;
    }
    return 'unsupported';
  });

  const handleRequestNotifications = async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    const permission = await window.Notification.requestPermission();
    setNotifStatus(permission);
  };

  const { overdue, today, upcoming, completed } = useMemo(() => {
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const endOfToday = startOfToday + 86_400_000;

    const all: Array<{ followUp: FollowUpItem; lead: Lead }> = [];
    for (const lead of leads) {
      for (const fu of lead.followUps) {
        all.push({ followUp: fu, lead });
      }
    }

    all.sort((a, b) => Date.parse(a.followUp.dueAt) - Date.parse(b.followUp.dueAt));

    const overdueList: typeof all = [];
    const todayList: typeof all = [];
    const upcomingList: typeof all = [];
    const completedList: typeof all = [];

    for (const item of all) {
      if (item.followUp.completed) {
        completedList.push(item);
        continue;
      }
      const dueMs = Date.parse(item.followUp.dueAt);
      if (dueMs < now.getTime() && dueMs < startOfToday) {
        overdueList.push(item);
      } else if (dueMs < endOfToday) {
        todayList.push(item);
      } else {
        upcomingList.push(item);
      }
    }

    return {
      overdue: overdueList,
      today: todayList,
      upcoming: upcomingList,
      completed: completedList,
    };
  }, [leads]);

  const renderGroup = (
    title: string,
    items: Array<{ followUp: FollowUpItem; lead: Lead }>,
    tone: 'red' | 'amber' | 'slate' | 'emerald',
  ) => {
    if (items.length === 0) return null;

    const headerColor =
      tone === 'red'
        ? 'text-red-700'
        : tone === 'amber'
          ? 'text-amber-700'
          : tone === 'emerald'
            ? 'text-emerald-700'
            : 'text-slate-700';

    return (
      <section className="rounded-xl border border-slate-200 bg-white">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <h3 className={`text-sm font-semibold ${headerColor}`}>{title}</h3>
          <span className="font-mono text-xs font-semibold tabular-nums text-slate-500">
            {items.length}
          </span>
        </div>

        <div className="divide-y divide-slate-200">
          {items.map(({ followUp, lead }) => {
            const waText = `Olá! Retomando nosso contato com a ${lead.name} sobre o diagnóstico digital. Conseguiu avaliar?`;
            const waUrl = buildWhatsAppWebUrl(lead.phone, waText);

            return (
              <div
                key={followUp.id}
                className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onSelectLead(lead)}
                      className="text-sm font-semibold text-slate-900 hover:text-blue-700"
                    >
                      {lead.name}
                    </button>
                    <span className="text-slate-300" aria-hidden="true">
                      ·
                    </span>
                    <span className="text-xs font-medium text-slate-600">{typeLabel[followUp.type]}</span>
                    <span className="text-slate-300" aria-hidden="true">
                      ·
                    </span>
                    <span className="font-mono text-xs tabular-nums text-slate-500">
                      {new Date(followUp.dueAt).toLocaleString('pt-BR', {
                        day: '2-digit',
                        month: '2-digit',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                  <p className="text-sm text-slate-600">{followUp.note || 'Follow-up programado'}</p>
                  <p className="font-mono text-xs tabular-nums text-slate-500">
                    {lead.phone || 'Sem telefone'} · {lead.city}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {!followUp.completed && waUrl && (
                    <a
                      href={waUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-700 bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-800 whitespace-nowrap shrink-0"
                    >
                      <MessageSquare className="h-3.5 w-3.5" />
                      WhatsApp
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                  {!followUp.completed && (
                    <button
                      type="button"
                      onClick={() => onSnoozeFollowUp(lead.id, followUp.id, 2)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                    >
                      <RotateCw className="h-3.5 w-3.5" />
                      +2 dias
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onToggleFollowUp(lead.id, followUp.id)}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                      followUp.completed
                        ? 'border-slate-300 bg-slate-100 text-slate-700 hover:bg-slate-200'
                        : 'border-slate-900 bg-slate-900 text-white hover:bg-slate-800'
                    }`}
                  >
                    <Check className="h-3.5 w-3.5" />
                    {followUp.completed ? 'Reabrir' : 'Concluir'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    );
  };

  const totalOpen = overdue.length + today.length + upcoming.length;

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Agenda de Lembretes e Follow-ups</h2>
          <p className="mt-0.5 text-sm text-slate-500">
            Garanta que nenhuma oportunidade esfrie com cadência programada de retornos e reuniões.
          </p>
        </div>

        <div className="flex items-center gap-3">
          {notifStatus === 'default' && (
            <button
              type="button"
              onClick={handleRequestNotifications}
              className="inline-flex items-center gap-2 rounded-lg border border-blue-700 bg-blue-50 px-3.5 py-2 text-xs font-semibold text-blue-800 hover:bg-blue-100 whitespace-nowrap shrink-0"
            >
              <Bell className="h-4 w-4" />
              Ativar Alertas no Navegador
            </button>
          )}
          {notifStatus === 'granted' && (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
              <Bell className="h-4 w-4" />
              Alertas ativos no navegador
            </span>
          )}
        </div>
      </div>

      {totalOpen === 0 && completed.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white px-6 py-12 text-center">
          <CalendarClock className="mx-auto h-8 w-8 text-slate-400" />
          <p className="mt-3 text-base font-semibold text-slate-900">Nenhum follow-up agendado</p>
          <p className="mt-1 text-sm text-slate-500">
            Abra qualquer lead na lista ou no funil e programe um lembrete de retorno em 1 clique.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {renderGroup('Atrasados (Prioridade Máxima)', overdue, 'red')}
          {renderGroup('Para Hoje', today, 'amber')}
          {renderGroup('Próximos Dias', upcoming, 'slate')}
          {renderGroup('Concluídos Recentemente', completed, 'emerald')}
        </div>
      )}
    </div>
  );
};
