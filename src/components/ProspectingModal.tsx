import React, { useState } from 'react';
import { Loader2, MapPin, Search, X } from 'lucide-react';
import { PRESET_CITIES, PRESET_NICHES } from '../data/presetLists';

import type { Lead, LeadList } from '../types/lead';

interface ProspectingModalProps {
  isOpen: boolean;
  authToken: string;
  onClose: () => void;
  onSuccess: (payload: {
    list: LeadList;
    leads: Lead[];
    totalFound: number;
    skippedDuplicates: number;
  }) => void;
}

export const ProspectingModal: React.FC<ProspectingModalProps> = ({
  isOpen,
  authToken,
  onClose,
  onSuccess,
}) => {
  const [niche, setNiche] = useState('Clínicas Odontológicas');
  const [segment, setSegment] = useState('');
  const [city, setCity] = useState('São Paulo, SP');
  const [pageSize, setPageSize] = useState(15);
  const [onlyWithoutSite, setOnlyWithoutSite] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!niche.trim() || !city.trim()) {
      setError('Preencha o nicho e a cidade para iniciar a busca no Google Meu Negócio.');
      return;
    }

    setIsLoading(true);
    setError(null);

    try {
      const response = await fetch('/api/places/prospect', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          niche: niche.trim(),
          segment: segment.trim(),
          city: city.trim(),
          pageSize,
          onlyWithoutSite,
        }),
      });

      const data = (await response.json()) as {
        list?: LeadList;
        leads?: Lead[];
        totalFound?: number;
        skippedDuplicates?: number;
        quotaExceeded?: boolean;
        error?: string;
      };

      if (response.status === 429 || data.quotaExceeded) {
        window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        setError('Limite diário da cota do Google Maps Platform atingido no momento.');
        return;
      }

      if (!response.ok) {
        setError(data.error || 'Não foi possível coletar empresas agora.');
        return;
      }

      const createdList: LeadList = data.list || {
        id: `lista-${Date.now()}`,
        name: `${segment.trim() ? `${niche.trim()} (${segment.trim()})` : niche.trim()} · ${city.trim()}`,
        niche: niche.trim(),
        city: city.trim(),
        description: `Coleta via Google Meu Negócio (${data.leads?.length ?? 0} empresa(s)).`,
        createdAt: new Date().toISOString(),
        source: 'google_places',
      };

      onSuccess({
        list: createdList,
        leads: Array.isArray(data.leads) ? data.leads : [],
        totalFound: data.totalFound ?? data.leads?.length ?? 0,
        skippedDuplicates: data.skippedDuplicates ?? 0,
      });
      onClose();
    } catch {
      setError('Erro de conexão ao consultar o servidor de prospecção.');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="prospecting-modal-title"
    >
      <div className="w-full max-w-xl rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div>
            <h2 id="prospecting-modal-title" className="text-lg font-semibold text-slate-900">
              Nova Coleta no Google Meu Negócio
            </h2>
            <p className="mt-0.5 text-sm text-slate-500">
              Busque empresas reais por nicho e cidade com auditoria automática de site e ficha GMN.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar janela de nova coleta"
            className="rounded-lg p-2 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5 p-6">
          <div>
            <label htmlFor="prospect-niche" className="block text-sm font-medium text-slate-800">
              Nicho / Categoria Principal
            </label>
            <input
              id="prospect-niche"
              type="text"
              value={niche}
              onChange={(e) => setNiche(e.target.value)}
              placeholder="Ex: Clínicas Odontológicas, Restaurantes, Imobiliárias"
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
              required
            />
            <div className="mt-2 flex flex-wrap gap-1.5">
              {PRESET_NICHES.map((item) => (
                <button
                  key={item}
                  type="button"
                  onClick={() => setNiche(item)}
                  className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    niche === item
                      ? 'border-blue-600 bg-blue-50 text-blue-700'
                      : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  {item}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="prospect-segment" className="block text-sm font-medium text-slate-800">
                Segmento / Especialidade (opcional)
              </label>
              <input
                id="prospect-segment"
                type="text"
                value={segment}
                onChange={(e) => setSegment(e.target.value)}
                placeholder="Ex: Implantes, Delivery, Alto Padrão"
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
              />
            </div>

            <div>
              <label htmlFor="prospect-city" className="block text-sm font-medium text-slate-800">
                Cidade / Região
              </label>
              <div className="relative mt-1.5">
                <MapPin className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
                <input
                  id="prospect-city"
                  type="text"
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  placeholder="Ex: Curitiba, PR"
                  className="w-full rounded-lg border border-slate-300 bg-white py-2.5 pl-9 pr-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
                  required
                />
              </div>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {PRESET_CITIES.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setCity(c)}
                className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  city === c
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                {c}
              </button>
            ))}
          </div>

          <div className="flex flex-col gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-3">
              <label htmlFor="prospect-size" className="text-sm font-medium text-slate-700">
                Limite de coleta:
              </label>
              <select
                id="prospect-size"
                value={pageSize}
                onChange={(e) => setPageSize(Number(e.target.value))}
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm font-mono text-slate-900 focus:border-blue-600 focus:outline-none"
              >
                <option value={10}>10 empresas</option>
                <option value={15}>15 empresas</option>
                <option value={20}>20 empresas</option>
              </select>
            </div>

            <label className="flex cursor-pointer items-center gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={onlyWithoutSite}
                onChange={(e) => setOnlyWithoutSite(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
              />
              <span>Salvar apenas empresas sem site próprio</span>
            </label>
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
            >
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-3 border-t border-slate-200 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={isLoading}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-5 py-2 text-sm font-semibold text-white transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              {isLoading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Vasculhando GMN...
                </>
              ) : (
                <>
                  <Search className="h-4 w-4" />
                  Coletar Leads Agora
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
