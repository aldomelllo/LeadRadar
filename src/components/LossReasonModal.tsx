import React, { useEffect, useState } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import type { Lead } from '../types/lead';
import { LOSS_REASON_OPTIONS } from '../utils/leadAudit';

interface LossReasonModalProps {
  lead: Lead | null;
  onCancel: () => void;
  onConfirm: (payload: { lossReason: string; mandatoryObs: string }) => void;
}

export const LossReasonModal: React.FC<LossReasonModalProps> = ({
  lead,
  onCancel,
  onConfirm,
}) => {
  const [lossReason, setLossReason] = useState<string>(LOSS_REASON_OPTIONS[0]);
  const [mandatoryObs, setMandatoryObs] = useState<string>('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!lead) return;
    setLossReason(lead.lossReason || LOSS_REASON_OPTIONS[0]);
    setMandatoryObs(lead.mandatoryObs || '');
    setError(null);
  }, [lead?.id]);

  if (!lead) return null;

  const trimmedObs = mandatoryObs.trim();
  const isValid = trimmedObs.length >= 5 && lossReason.trim().length > 0;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isValid) {
      setError('Preencha a OBS obrigatória com pelo menos 5 caracteres explicando o motivo da perda.');
      return;
    }
    onConfirm({
      lossReason: lossReason.trim(),
      mandatoryObs: trimmedObs,
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="loss-modal-title"
    >
      <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div className="flex items-start gap-2.5">
            <div className="mt-0.5 rounded-lg bg-red-50 p-2 text-red-700">
              <AlertTriangle className="h-4 w-4" />
            </div>
            <div>
              <h2 id="loss-modal-title" className="text-base font-bold text-slate-900">
                Registrar Motivo de Perda (OBS Obrigatória)
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Lead: <strong className="text-slate-800">{lead.name}</strong>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Cancelar marcação de perdido"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-5">
          <div>
            <label htmlFor="loss-reason-select" className="block text-xs font-semibold text-slate-700">
              Categoria do motivo de perda *
            </label>
            <select
              id="loss-reason-select"
              value={lossReason}
              onChange={(e) => setLossReason(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-red-600 focus:outline-none"
            >
              {LOSS_REASON_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="loss-mandatory-obs" className="block text-xs font-semibold text-slate-700">
              OBS detalhada (obrigatória para filtros e relatórios futuros) *
            </label>
            <textarea
              id="loss-mandatory-obs"
              rows={4}
              value={mandatoryObs}
              onChange={(e) => {
                setMandatoryObs(e.target.value);
                if (error) setError(null);
              }}
              placeholder="Ex.: Falou que já tem agência contratada até agosto; pediu para retomar em setembro com proposta focada em GMN..."
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white p-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-red-600 focus:outline-none"
              required
            />
            <p className="mt-1 text-xs text-slate-500">
              Mínimo de 5 caracteres ({trimmedObs.length}/5). Esse registro aparecerá nos filtros de Contatos, Tabela e Relatórios.
            </p>
          </div>

          {error && (
            <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-800">
              {error}
            </p>
          )}

          <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-3">
            <button
              type="button"
              onClick={onCancel}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={!isValid}
              className="rounded-lg bg-red-700 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-red-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Confirmar Perdido e Salvar OBS
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
