import React, { useMemo, useState } from 'react';
import {
  BookOpen,
  Check,
  CheckCircle2,
  Copy,
  Edit3,
  ExternalLink,
  Loader2,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { ArgumentCandidate, ArgumentEntry } from '../types/lead';
import { sanitizeHttpUrl } from '../utils/leadAudit';

interface ArgumentsBaseViewProps {
  argumentsDb: ArgumentEntry[];
  authToken: string;
  canResearchAi?: boolean;
  onAddArgument: (entry: Omit<ArgumentEntry, 'id' | 'createdAt' | 'updatedAt'>) => void;
  onUpdateArgument: (id: string, patch: Partial<ArgumentEntry>) => void;
  onDeleteArgument: (id: string) => void;
}

interface ArgumentFormState {
  niche: string;
  topic: string;
  head: string;
  summary: string;
  sourceLink: string;
}

const EMPTY_ARG_FORM: ArgumentFormState = {
  niche: '',
  topic: '',
  head: '',
  summary: '',
  sourceLink: '',
};

export const ArgumentsBaseView: React.FC<ArgumentsBaseViewProps> = ({
  argumentsDb,
  authToken,
  canResearchAi = true,
  onAddArgument,
  onUpdateArgument,
  onDeleteArgument,
}) => {
  const [activeTab, setActiveTab] = useState<'faq' | 'pesquisa'>('faq');
  const effectiveTab = canResearchAi ? activeTab : 'faq';

  // FAQ filter state
  const [search, setSearch] = useState('');
  const [selectedNiche, setSelectedNiche] = useState<string>('todos');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Manual create / edit modal
  const [isEditorOpen, setIsEditorOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<ArgumentFormState>(EMPTY_ARG_FORM);
  const [formError, setFormError] = useState<string | null>(null);

  // Guided Research & Curation state
  const [researchNiche, setResearchNiche] = useState('Estética');
  const [researchTopics, setResearchTopics] = useState(
    'Importância de ter site próprio, impacto das avaliações no Google Meu Negócio, objeção "só uso Instagram"',
  );
  const [isResearching, setIsResearching] = useState(false);
  const [researchError, setResearchError] = useState<string | null>(null);
  const [researchNotice, setResearchNotice] = useState<string | null>(null);
  const [candidates, setCandidates] = useState<ArgumentCandidate[]>([]);

  const niches = useMemo(() => {
    const set = new Set<string>();
    for (const item of argumentsDb) {
      if (item.niche) set.add(item.niche);
    }
    return Array.from(set).sort();
  }, [argumentsDb]);

  const filteredFaq = useMemo(() => {
    const q = search.trim().toLowerCase();
    return argumentsDb.filter((item) => {
      if (selectedNiche !== 'todos' && item.niche !== selectedNiche) return false;
      if (!q) return true;
      const hay = `${item.niche} ${item.topic} ${item.head} ${item.summary} ${item.sourceLink}`.toLowerCase();
      return hay.includes(q);
    });
  }, [argumentsDb, search, selectedNiche]);

  const handleCopy = (entry: ArgumentEntry) => {
    const safeLink = sanitizeHttpUrl(entry.sourceLink);
    const text = safeLink
      ? `${entry.head}\n${entry.summary}\nFonte: ${safeLink}`
      : `${entry.head}\n${entry.summary}`;
    navigator.clipboard?.writeText(text);
    setCopiedId(entry.id);
    setTimeout(() => setCopiedId((c) => (c === entry.id ? null : c)), 1800);
  };

  const openNewManual = () => {
    setEditingId(null);
    setForm({
      ...EMPTY_ARG_FORM,
      niche: selectedNiche !== 'todos' ? selectedNiche : '',
    });
    setFormError(null);
    setIsEditorOpen(true);
  };

  const openEdit = (entry: ArgumentEntry) => {
    setEditingId(entry.id);
    setForm({
      niche: entry.niche,
      topic: entry.topic,
      head: entry.head,
      summary: entry.summary,
      sourceLink: entry.sourceLink,
    });
    setFormError(null);
    setIsEditorOpen(true);
  };

  const handleSaveManual = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.niche.trim() || !form.head.trim() || !form.summary.trim()) {
      setFormError('Preencha pelo menos Nicho, Head (título) e Resumo/Argumento.');
      return;
    }

    const safeUrl = sanitizeHttpUrl(form.sourceLink) || '';
    if (form.sourceLink.trim() && !safeUrl) {
      setFormError('Informe um link válido começando com http:// ou https://.');
      return;
    }

    if (editingId) {
      onUpdateArgument(editingId, {
        niche: form.niche.trim(),
        topic: form.topic.trim() || 'Argumento Comercial',
        head: form.head.trim(),
        summary: form.summary.trim(),
        sourceLink: safeUrl,
      });
    } else {
      onAddArgument({
        niche: form.niche.trim(),
        topic: form.topic.trim() || 'Argumento Comercial',
        head: form.head.trim(),
        summary: form.summary.trim(),
        sourceLink: safeUrl,
        source: 'manual',
      });
    }

    setIsEditorOpen(false);
    setEditingId(null);
  };

  const handleRunResearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!researchNiche.trim() || !researchTopics.trim()) {
      setResearchError('Defina o nicho e os assuntos/objeções que deseja pesquisar.');
      return;
    }

    setIsResearching(true);
    setResearchError(null);
    setResearchNotice(null);

    try {
      const res = await fetch('/api/arguments/research', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          niche: researchNiche.trim(),
          topics: researchTopics.trim(),
        }),
      });
      const rawBody = await res.text();
      let data: {
        candidates?: ArgumentCandidate[];
        cached?: boolean;
        usedGrounding?: boolean;
        searchProvider?: string;
        aiCurated?: boolean;
        error?: string;
      } = {};
      try {
        data = rawBody ? (JSON.parse(rawBody) as typeof data) : {};
      } catch {
        data = {
          error:
            res.status === 504
              ? 'A pesquisa demorou demais no servidor (timeout). Tente novamente com termos mais curtos.'
              : `Resposta inesperada do servidor (HTTP ${res.status}). Tente novamente.`,
        };
      }

      if (!res.ok) {
        setResearchError(data.error || `Falha ao buscar referências para este nicho (HTTP ${res.status}).`);
        return;
      }

      const list = data.candidates || [];
      setCandidates(list);
      if (list.length === 0) {
        setResearchNotice('Nenhuma referência sólida retornada para esses termos. Tente detalhar o assunto.');
      } else {
        const providerLabels: Record<string, string> = {
          google_news_rss: 'Google Notícias · matérias reais',
          serper: 'Google Search (Serper) · matérias reais',
          tavily: 'Web Search (Tavily) · matérias reais',
          gemini_grounding: 'Google Search · fontes verificadas',
        };
        const providerTag = data.searchProvider ? providerLabels[data.searchProvider] || '' : '';
        const modeTag = data.cached
          ? ' (cache econômico)'
          : providerTag
            ? ` (${providerTag})`
            : '';
        const fallbackNote =
          data.aiCurated === false
            ? ' A IA estava temporariamente ocupada, então trouxemos as matérias reais direto para você conferir e editar o resumo.'
            : '';
        setResearchNotice(
          `${list.length} sugestão(ões) encontrada(s)${modeTag}.${fallbackNote} Clique em "Conferir fonte original" para abrir a matéria real antes de aprovar.`,
        );
      }
    } catch {
      setResearchError('Erro de conexão ao pesquisar argumentos. Verifique sua internet e tente novamente.');
    } finally {
      setIsResearching(false);
    }
  };

  const updateCandidateField = (
    id: string,
    field: keyof ArgumentCandidate,
    value: string,
  ) => {
    setCandidates((prev) =>
      prev.map((c) => (c.id === id ? { ...c, [field]: value } : c)),
    );
  };

  const handleApproveCandidate = (candidate: ArgumentCandidate) => {
    onAddArgument({
      niche: candidate.niche.trim() || researchNiche.trim(),
      topic: candidate.topic.trim() || 'Pesquisa Curada',
      head: candidate.head.trim(),
      summary: candidate.summary.trim(),
      sourceLink: sanitizeHttpUrl(candidate.sourceLink) || '',
      source: 'pesquisa_aprovada',
    });
    setCandidates((prev) => prev.filter((c) => c.id !== candidate.id));
    setResearchNotice(`Argumento "${candidate.head}" aprovado e salvo na Base FAQ!`);
  };

  const handleDiscardCandidate = (id: string) => {
    setCandidates((prev) => prev.filter((c) => c.id !== id));
  };

  return (
    <div className="space-y-4">
      {/* Top Tabs & Action */}
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
          <button
            type="button"
            onClick={() => setActiveTab('faq')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
              effectiveTab === 'faq'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <BookOpen className="h-3.5 w-3.5" />
            Base Aprovada / FAQ ({argumentsDb.length})
          </button>
          {canResearchAi && (
            <button
              type="button"
              onClick={() => setActiveTab('pesquisa')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                effectiveTab === 'pesquisa'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" />
              Pesquisar e Curar Argumentos
              {candidates.length > 0 && (
                <span className="ml-1 rounded bg-blue-700 px-1.5 py-0.5 font-mono text-[10px] text-white">
                  {candidates.length}
                </span>
              )}
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={openNewManual}
          className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
        >
          <Plus className="h-3.5 w-3.5" />
          Novo Argumento Manual
        </button>
      </section>

      {/* TAB 1: Approved FAQ Base */}
      {effectiveTab === 'faq' && (
        <div className="space-y-4">
          <section className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-12">
            <div className="relative sm:col-span-8">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <input
                type="search"
                aria-label="Buscar argumento por palavra-chave, nicho ou assunto"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar argumento por nicho, objeção, head ou fonte..."
                className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>
            <select
              aria-label="Filtrar argumentos por nicho"
              value={selectedNiche}
              onChange={(e) => setSelectedNiche(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-800 sm:col-span-4"
            >
              <option value="todos">Todos os nichos ({niches.length})</option>
              {niches.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </section>

          {filteredFaq.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white px-6 py-12 text-center">
              <p className="text-sm font-semibold text-slate-900">Nenhum argumento encontrado na base</p>
              <p className="mt-1 text-xs text-slate-500">
                Cadastre um argumento manual ou use a aba "Pesquisar e Curar Argumentos" para buscar dados embasados e aprovar.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
              {filteredFaq.map((entry) => {
                const safeLink = sanitizeHttpUrl(entry.sourceLink);
                return (
                  <article
                    key={entry.id}
                    className="flex flex-col justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4"
                  >
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="rounded-md bg-slate-900 px-2 py-0.5 font-semibold text-white">
                            {entry.niche}
                          </span>
                          <span className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 font-medium text-slate-700">
                            {entry.topic}
                          </span>
                        </div>
                        <span className="text-[11px] text-slate-400">
                          {entry.source === 'pesquisa_aprovada' ? 'Curado e Aprovado' : 'Manual'}
                        </span>
                      </div>

                      <h3 className="text-sm font-bold text-slate-900">{entry.head}</h3>
                      <p className="text-xs leading-relaxed text-slate-700">{entry.summary}</p>

                      {safeLink && (
                        <a
                          href={safeLink}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline"
                        >
                          <ExternalLink className="h-3 w-3 shrink-0" />
                          <span className="truncate">{safeLink.replace(/^https?:\/\//, '')}</span>
                        </a>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5">
                      <button
                        type="button"
                        onClick={() => handleCopy(entry)}
                        className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                      >
                        {copiedId === entry.id ? (
                          <>
                            <Check className="h-3.5 w-3.5 text-emerald-700" />
                            Copiado
                          </>
                        ) : (
                          <>
                            <Copy className="h-3.5 w-3.5" />
                            Copiar argumento
                          </>
                        )}
                      </button>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEdit(entry)}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                          Editar
                        </button>
                        {confirmDeleteId === entry.id ? (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                onDeleteArgument(entry.id);
                                setConfirmDeleteId(null);
                              }}
                              className="rounded-md bg-red-700 px-2 py-1 text-xs font-semibold text-white hover:bg-red-800"
                            >
                              Excluir
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="rounded-md border border-slate-300 px-2 py-1 text-xs text-slate-600"
                            >
                              Não
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(entry.id)}
                            aria-label={`Excluir argumento ${entry.head}`}
                            className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-white px-2 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: Guided Research & Approval */}
      {canResearchAi && effectiveTab === 'pesquisa' && (
        <div className="space-y-4">
          <section className="rounded-xl border border-slate-200 bg-white p-5">
            <h2 className="text-sm font-bold text-slate-900">
              Busca Dirigida de Argumentos e Dados (com Aprovação Manual)
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              A plataforma não busca nada aleatoriamente: você define o nicho e os assuntos/objeções abaixo. Os resultados aparecem como rascunho para você ler, editar e decidir o que entra no seu FAQ interno.
            </p>

            <form onSubmit={handleRunResearch} className="mt-4 space-y-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                <div className="sm:col-span-4">
                  <label htmlFor="research-niche" className="block text-xs font-semibold text-slate-700">
                    Nicho alvo *
                  </label>
                  <input
                    id="research-niche"
                    type="text"
                    value={researchNiche}
                    onChange={(e) => setResearchNiche(e.target.value)}
                    placeholder="Ex.: Estética, Odontologia, Advogados"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                    required
                  />
                </div>
                <div className="sm:col-span-8">
                  <label htmlFor="research-topics" className="block text-xs font-semibold text-slate-700">
                    Assuntos / Objeções a pesquisar *
                  </label>
                  <input
                    id="research-topics"
                    type="text"
                    value={researchTopics}
                    onChange={(e) => setResearchTopics(e.target.value)}
                    placeholder="Ex.: Importância de ter site próprio, impacto do Google Meu Negócio, dados do Sebrae..."
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                    required
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="submit"
                  disabled={isResearching}
                  className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
                >
                  {isResearching ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Search className="h-4 w-4" />
                  )}
                  {isResearching ? 'Varrendo fontes confiáveis...' : 'Buscar Argumentos para Revisão'}
                </button>
                <span className="text-xs text-slate-500">
                  Nada é salvo automaticamente sem sua aprovação.
                </span>
              </div>
            </form>

            {researchError && (
              <p role="alert" className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-800">
                {researchError}
              </p>
            )}
            {researchNotice && (
              <p role="status" className="mt-3 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-medium text-blue-900">
                {researchNotice}
              </p>
            )}
          </section>

          {/* Candidates Queue for Review */}
          {candidates.length > 0 && (
            <section className="space-y-3">
              <h3 className="text-sm font-bold text-slate-900">
                Candidatos para Ponderação e Aprovação ({candidates.length})
              </h3>
              <div className="space-y-3">
                {candidates.map((cand) => {
                  const safeUrl = sanitizeHttpUrl(cand.sourceLink);
                  return (
                    <div
                      key={cand.id}
                      className="space-y-3 rounded-xl border border-amber-200 bg-white p-4"
                    >
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-500">Nicho</label>
                          <input
                            type="text"
                            value={cand.niche}
                            onChange={(e) => updateCandidateField(cand.id, 'niche', e.target.value)}
                            className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-500">Assunto</label>
                          <input
                            type="text"
                            value={cand.topic}
                            onChange={(e) => updateCandidateField(cand.id, 'topic', e.target.value)}
                            className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <label className="block text-[11px] font-semibold text-slate-500">
                            Head / Título do Argumento
                          </label>
                          <input
                            type="text"
                            value={cand.head}
                            onChange={(e) => updateCandidateField(cand.id, 'head', e.target.value)}
                            className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs font-semibold text-slate-900"
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <label className="block text-[11px] font-semibold text-slate-500">
                            Resumo / Contra-argumento para conversa (editável)
                          </label>
                          <textarea
                            rows={3}
                            value={cand.summary}
                            onChange={(e) => updateCandidateField(cand.id, 'summary', e.target.value)}
                            className="mt-1 w-full rounded-md border border-slate-300 p-2.5 text-xs leading-relaxed text-slate-900"
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <label className="block text-[11px] font-semibold text-slate-500">Link de referência</label>
                          <input
                            type="text"
                            value={cand.sourceLink}
                            onChange={(e) => updateCandidateField(cand.id, 'sourceLink', e.target.value)}
                            className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
                          />
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
                        {safeUrl ? (
                          <a
                            href={safeUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline"
                          >
                            Conferir fonte original
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        ) : (
                          <span className="text-xs text-slate-400">Sem link externo informado</span>
                        )}

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleDiscardCandidate(cand.id)}
                            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            Descartar
                          </button>
                          <button
                            type="button"
                            onClick={() => handleApproveCandidate(cand)}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            Aprovar e Salvar no FAQ
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      )}

      {/* Manual Create / Edit Modal */}
      {isEditorOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="arg-editor-title"
        >
          <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <h3 id="arg-editor-title" className="text-base font-bold text-slate-900">
                {editingId ? 'Editar Argumento do FAQ' : 'Novo Argumento Comercial'}
              </h3>
              <button
                type="button"
                onClick={() => setIsEditorOpen(false)}
                aria-label="Fechar editor de argumento"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveManual} className="space-y-3 p-5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="arg-niche" className="block text-xs font-semibold text-slate-700">
                    Nicho *
                  </label>
                  <input
                    id="arg-niche"
                    type="text"
                    value={form.niche}
                    onChange={(e) => setForm({ ...form, niche: e.target.value })}
                    placeholder="Ex.: Estética"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                    required
                  />
                </div>
                <div>
                  <label htmlFor="arg-topic" className="block text-xs font-semibold text-slate-700">
                    Assunto / Objeção
                  </label>
                  <input
                    id="arg-topic"
                    type="text"
                    value={form.topic}
                    onChange={(e) => setForm({ ...form, topic: e.target.value })}
                    placeholder="Ex.: Site Institucional"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="arg-head" className="block text-xs font-semibold text-slate-700">
                  Head (Título do argumento) *
                </label>
                <input
                  id="arg-head"
                  type="text"
                  value={form.head}
                  onChange={(e) => setForm({ ...form, head: e.target.value })}
                  placeholder="Ex.: A importância de ter um site na estética"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                  required
                />
              </div>

              <div>
                <label htmlFor="arg-summary" className="block text-xs font-semibold text-slate-700">
                  Resumo / Argumento para conversa *
                </label>
                <textarea
                  id="arg-summary"
                  rows={4}
                  value={form.summary}
                  onChange={(e) => setForm({ ...form, summary: e.target.value })}
                  placeholder="Ex.: Segundo o Sebrae, ter um site institucional aumenta a confiança do paciente..."
                  className="mt-1 w-full rounded-lg border border-slate-300 p-3 text-sm text-slate-900"
                  required
                />
              </div>

              <div>
                <label htmlFor="arg-link" className="block text-xs font-semibold text-slate-700">
                  Link de embasamento
                </label>
                <input
                  id="arg-link"
                  type="text"
                  value={form.sourceLink}
                  onChange={(e) => setForm({ ...form, sourceLink: e.target.value })}
                  placeholder="https://..."
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900"
                />
              </div>

              {formError && (
                <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-800">
                  {formError}
                </p>
              )}

              <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-3">
                <button
                  type="button"
                  onClick={() => setIsEditorOpen(false)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800"
                >
                  Salvar no FAQ
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
