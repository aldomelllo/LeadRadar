import { sanitizeHttpUrl } from '../src/utils/leadAudit.js';

export interface RealWebArticle {
  title: string;
  source: string;
  url: string;
  snippet?: string;
  publishedAt?: string;
}

export type WebSearchProvider = 'serper' | 'tavily' | 'google_news_rss';

export interface WebSearchResult {
  provider: WebSearchProvider;
  articles: RealWebArticle[];
}

const PORTUGUESE_STOP_WORDS = new Set([
  'a', 'o', 'as', 'os', 'de', 'da', 'do', 'das', 'dos', 'em', 'no', 'na', 'nos', 'nas',
  'um', 'uma', 'uns', 'umas', 'para', 'por', 'com', 'sem', 'que', 'se', 'e', 'ou',
  'ter', 'usar', 'uso', 'so', 'só', 'mais', 'menos', 'como', 'sobre', 'entre',
  'importancia', 'importância', 'impacto', 'objecao', 'objeção', 'objecoes', 'objeções',
  'argumento', 'argumentos', 'vendas', 'vender', 'porque', 'porquê', 'muito', 'muita',
  'esse', 'essa', 'isso', 'este', 'esta', 'isto', 'meu', 'minha', 'seu', 'sua',
]);

const BLOCKED_NEWS_SOURCES = new Set([
  'instagram',
  'facebook',
  'tiktok',
  'youtube',
  'x',
  'twitter',
  'kwai',
  'pinterest',
]);

const OFF_TOPIC_CRIME_PATTERN =
  /\b(morto|morta|assassinad[oa]|homic[ií]dio|latroc[ií]nio|estupr[oa]|pres[oa]\s+em\s+flagrante|tr[aá]fico\s+de\s+drogas|tiroteio)\b/i;

function decodeXmlEntities(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCharCode(Number(dec)))
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractCleanKeywords(input: string): string[] {
  return input
    .replace(/["“”'’()[\]{}]/g, ' ')
    .split(/\s+/)
    .map((w) => w.replace(/^[,.;:!?-]+|[,.;:!?-]+$/g, ''))
    .filter((w) => w.length >= 3 && !PORTUGUESE_STOP_WORDS.has(w.toLowerCase()));
}

export function buildBrazilianSearchQueries(niche: string, topics: string): string[] {
  const cleanNiche = niche.trim();
  const cleanTopics = topics.trim();
  const lowerTopics = cleanTopics.toLowerCase();
  const queries: string[] = [];
  const seen = new Set<string>();

  const pushQuery = (q: string) => {
    const normalized = q.replace(/\s+/g, ' ').trim();
    const key = normalized.toLowerCase();
    if (normalized.length >= 4 && !seen.has(key)) {
      seen.add(key);
      queries.push(normalized);
    }
  };

  // 1. Niche + marketing digital (almost always yields rich Brazilian B2B articles)
  pushQuery(`${cleanNiche} marketing digital clientes`);

  // 2. Split user topics by commas/semicolons into focused sub-queries
  const phrases = cleanTopics
    .split(/[,;\n]+/)
    .map((p) => p.trim())
    .filter(Boolean);

  for (const phrase of phrases.slice(0, 3)) {
    const kw = extractCleanKeywords(phrase).slice(0, 4).join(' ');
    if (kw) {
      pushQuery(`${cleanNiche} ${kw}`);
    }
  }

  // 3. High-signal B2B digital presence queries when topics mention site / GMN / Instagram
  if (lowerTopics.includes('google') || lowerTopics.includes('gmn') || lowerTopics.includes('avalia')) {
    pushQuery('Google Meu Negócio avaliações clientes empresas');
  }
  if (lowerTopics.includes('site') || lowerTopics.includes('website') || lowerTopics.includes('domínio')) {
    pushQuery('site próprio pequenas empresas Sebrae vendas');
  }
  if (lowerTopics.includes('instagram') || lowerTopics.includes('rede')) {
    pushQuery('depender só Instagram site próprio empresas clientes');
  }

  return queries.slice(0, 4);
}

export function parseGoogleNewsRss(xml: string): RealWebArticle[] {
  const articles: RealWebArticle[] = [];
  const itemMatches = xml.matchAll(/<item>([\s\S]*?)<\/item>/gi);

  for (const match of itemMatches) {
    const block = match[1];
    const rawTitle = (block.match(/<title>([\s\S]*?)<\/title>/i) || [])[1] || '';
    const rawLink = (block.match(/<link>([\s\S]*?)<\/link>/i) || [])[1] || '';
    const rawSource = (block.match(/<source[^>]*>([\s\S]*?)<\/source>/i) || [])[1] || '';
    const rawPubDate = (block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i) || [])[1] || '';

    const fullTitle = decodeXmlEntities(rawTitle);
    const source = decodeXmlEntities(rawSource);
    const safeUrl = sanitizeHttpUrl(decodeXmlEntities(rawLink));

    if (!fullTitle || !safeUrl) continue;
    if (BLOCKED_NEWS_SOURCES.has(source.toLowerCase())) continue;
    if (OFF_TOPIC_CRIME_PATTERN.test(fullTitle)) continue;

    // Strip trailing " - Source Name" suffix from Google News titles for cleaner display
    const title =
      source && fullTitle.endsWith(` - ${source}`)
        ? fullTitle.slice(0, fullTitle.length - (` - ${source}`).length).trim()
        : fullTitle;

    articles.push({
      title,
      source: source || 'Google Notícias',
      url: safeUrl,
      publishedAt: rawPubDate ? decodeXmlEntities(rawPubDate) : undefined,
    });
  }

  return articles;
}

async function searchViaSerper(
  queries: string[],
  apiKey: string,
  fetchImpl: typeof fetch,
): Promise<RealWebArticle[]> {
  const results = await Promise.all(
    queries.slice(0, 3).map(async (q) => {
      try {
        const res = await fetchImpl('https://google.serper.dev/search', {
          method: 'POST',
          headers: {
            'X-API-KEY': apiKey,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ q, gl: 'br', hl: 'pt-br', num: 6 }),
          signal: AbortSignal.timeout(7000),
        });
        if (!res.ok) return [];
        const data = (await res.json()) as {
          organic?: Array<{ title?: string; link?: string; snippet?: string; date?: string }>;
        };
        return (data.organic || [])
          .map((item): RealWebArticle | null => {
            const safeUrl = sanitizeHttpUrl(item.link);
            if (!safeUrl || !item.title) return null;
            let host = '';
            try {
              host = new URL(safeUrl).hostname.replace(/^www\./, '');
            } catch {
              host = '';
            }
            if (BLOCKED_NEWS_SOURCES.has(host.split('.')[0])) return null;
            return {
              title: item.title.trim(),
              source: host || 'Web',
              url: safeUrl,
              snippet: item.snippet?.trim(),
              publishedAt: item.date?.trim(),
            };
          })
          .filter((x): x is RealWebArticle => x !== null);
      } catch {
        return [];
      }
    }),
  );

  return results.flat();
}

async function searchViaTavily(
  queries: string[],
  apiKey: string,
  fetchImpl: typeof fetch,
): Promise<RealWebArticle[]> {
  const results = await Promise.all(
    queries.slice(0, 2).map(async (q) => {
      try {
        const res = await fetchImpl('https://api.tavily.com/search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            api_key: apiKey,
            query: `${q} Brasil`,
            max_results: 8,
            search_depth: 'basic',
          }),
          signal: AbortSignal.timeout(7000),
        });
        if (!res.ok) return [];
        const data = (await res.json()) as {
          results?: Array<{ title?: string; url?: string; content?: string }>;
        };
        return (data.results || [])
          .map((item): RealWebArticle | null => {
            const safeUrl = sanitizeHttpUrl(item.url);
            if (!safeUrl || !item.title) return null;
            let host = '';
            try {
              host = new URL(safeUrl).hostname.replace(/^www\./, '');
            } catch {
              host = '';
            }
            if (BLOCKED_NEWS_SOURCES.has(host.split('.')[0])) return null;
            return {
              title: item.title.trim(),
              source: host || 'Web',
              url: safeUrl,
              snippet: item.content?.slice(0, 280).trim(),
            };
          })
          .filter((x): x is RealWebArticle => x !== null);
      } catch {
        return [];
      }
    }),
  );

  return results.flat();
}

async function searchViaGoogleNewsRss(
  queries: string[],
  fetchImpl: typeof fetch,
): Promise<RealWebArticle[]> {
  const results = await Promise.all(
    queries.map(async (q) => {
      try {
        const rssUrl = `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=pt-BR&gl=BR&ceid=BR:pt-419`;
        const res = await fetchImpl(rssUrl, {
          headers: {
            'User-Agent': 'Mozilla/5.0 (compatible; LeadRadar/1.0)',
            Accept: 'application/rss+xml, application/xml, text/xml',
          },
          signal: AbortSignal.timeout(7000),
        });
        if (!res.ok) return [];
        const xml = await res.text();
        return parseGoogleNewsRss(xml).slice(0, 6);
      } catch {
        return [];
      }
    }),
  );

  return results.flat();
}

function deduplicateArticles(articles: RealWebArticle[], limit = 18): RealWebArticle[] {
  const seenUrls = new Set<string>();
  const seenTitles = new Set<string>();
  const unique: RealWebArticle[] = [];

  for (const article of articles) {
    const urlKey = article.url.toLowerCase();
    const titleKey = article.title.toLowerCase().slice(0, 70);
    if (seenUrls.has(urlKey) || seenTitles.has(titleKey)) continue;
    seenUrls.add(urlKey);
    seenTitles.add(titleKey);
    unique.push(article);
    if (unique.length >= limit) break;
  }

  return unique;
}

export async function searchRealBrazilianArticles(
  niche: string,
  topics: string,
  options: { fetchImpl?: typeof fetch; serperApiKey?: string; tavilyApiKey?: string } = {},
): Promise<WebSearchResult> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const queries = buildBrazilianSearchQueries(niche, topics);

  const serperKey = (options.serperApiKey ?? process.env.SERPER_API_KEY ?? '').trim();
  if (serperKey) {
    try {
      const serperArticles = deduplicateArticles(await searchViaSerper(queries, serperKey, fetchImpl));
      if (serperArticles.length > 0) {
        return { provider: 'serper', articles: serperArticles };
      }
    } catch {
      // Fall through to next provider
    }
  }

  const tavilyKey = (options.tavilyApiKey ?? process.env.TAVILY_API_KEY ?? '').trim();
  if (tavilyKey) {
    try {
      const tavilyArticles = deduplicateArticles(await searchViaTavily(queries, tavilyKey, fetchImpl));
      if (tavilyArticles.length > 0) {
        return { provider: 'tavily', articles: tavilyArticles };
      }
    } catch {
      // Fall through to Google News RSS
    }
  }

  const rssArticles = deduplicateArticles(await searchViaGoogleNewsRss(queries, fetchImpl));
  return { provider: 'google_news_rss', articles: rssArticles };
}
