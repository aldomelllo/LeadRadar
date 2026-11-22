import type {
  BusinessOperationalStatus,
  FunnelStage,
  GmnFreshness,
  Lead,
  LeadOpeningHours,
  LiveHoursState,
  RawGooglePlace,
  ServiceDeliveryModel,
  ServiceNeed,
  SocialLinks,
  SocialStatus,
  WebsiteStatus,
} from '../types/lead.ts';

export const FUNNEL_STAGES: ReadonlyArray<{
  id: FunnelStage;
  label: string;
  shortLabel: string;
  description: string;
}> = [
  {
    id: 'novo',
    label: 'Novo Lead',
    shortLabel: 'Novos',
    description: 'Coletados e prontos para o primeiro contato',
  },
  {
    id: 'mensagem_enviada',
    label: 'Mensagem Enviada',
    shortLabel: 'Contatados',
    description: 'Primeiro contato registrado (proteção contra duplicidade)',
  },
  {
    id: 'em_negociacao',
    label: 'Em Negociação',
    shortLabel: 'Negociação',
    description: 'Respondeu ou em qualificação de escopo',
  },
  {
    id: 'meet_agendado',
    label: 'Reunião Meet Agendada',
    shortLabel: 'Meet Agendado',
    description: 'Apresentação de diagnóstico marcada',
  },
  {
    id: 'fechado',
    label: 'Fechado / Ganho',
    shortLabel: 'Fechados',
    description: 'Contrato assinado e venda concluída',
  },
  {
    id: 'perdido',
    label: 'Perdido',
    shortLabel: 'Perdidos',
    description: 'Sem interesse no momento ou fora do perfil (OBS obrigatória)',
  },
];

export const LOSS_REASON_OPTIONS: ReadonlyArray<string> = [
  'Sem orçamento no momento',
  'Já possui agência / fornecedor',
  'Não respondeu após follow-ups',
  'Sem interesse agora / prioridade baixa',
  'Telefone incorreto ou inativo',
  'Empresa fechada / encerrada',
  'Fora do perfil / ticket baixo',
  'Outro motivo',
];

const SOCIAL_DOMAINS = [
  'instagram.com',
  'facebook.com',
  'fb.com',
  'linkedin.com',
  'tiktok.com',
  'linktr.ee',
  'wa.me',
  'api.whatsapp.com',
];

/**
 * Validates and normalizes user-supplied HTTP/HTTPS URLs.
 * Blocks unsafe schemes such as javascript: or data:.
 */
export function sanitizeHttpUrl(rawUrl: string | undefined | null): string | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    if (!parsed.hostname || !parsed.hostname.includes('.')) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function normalizeBrazilianPhoneToWhatsApp(rawPhone: string | undefined | null): string {
  if (!rawPhone) return '';
  const digits = rawPhone.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('55') && (digits.length === 12 || digits.length === 13)) {
    return digits;
  }
  if (digits.length === 10 || digits.length === 11) {
    return `55${digits}`;
  }
  if (digits.length >= 8 && digits.length <= 15) {
    return digits;
  }
  return '';
}

export function classifyWebsite(websiteUri?: string | null): {
  websiteStatus: WebsiteStatus;
  extractedSocial: SocialLinks;
} {
  if (!websiteUri || !websiteUri.trim()) {
    return { websiteStatus: 'sem_site', extractedSocial: {} };
  }

  const lower = websiteUri.toLowerCase();
  const extractedSocial: SocialLinks = {};

  if (lower.includes('instagram.com')) {
    extractedSocial.instagram = websiteUri;
  } else if (lower.includes('facebook.com') || lower.includes('fb.com')) {
    extractedSocial.facebook = websiteUri;
  } else if (lower.includes('linkedin.com')) {
    extractedSocial.linkedin = websiteUri;
  }

  const isSocialOrLinkHub = SOCIAL_DOMAINS.some((domain) => lower.includes(domain));
  return {
    websiteStatus: isSocialOrLinkHub ? 'apenas_rede_social' : 'proprio',
    extractedSocial,
  };
}

export function evaluateSocialStatus(socialLinks: SocialLinks): SocialStatus {
  const count = [socialLinks.instagram, socialLinks.facebook, socialLinks.linkedin].filter(Boolean).length;
  if (count >= 2) return 'ativo';
  if (count === 1) return 'parcial';
  return 'ausente';
}

/**
 * Evaluates GMN profile completeness and freshness accurately.
 * Note: Google Places Text Search returns up to 5 "most relevant" reviews (not guaranteed most recent)
 * and up to 10 photo references. Therefore, businesses with photos, opening hours, and solid review counts
 * are never falsely flagged as "sem fotos" or "desatualizadas".
 */
export function evaluateGmnFreshness(
  reviews: Array<{ publishTime?: string }> | undefined,
  photoCount: number,
  hasHours: boolean,
  reviewCount: number,
  nowMs: number = Date.now(),
): {
  gmnFreshness: GmnFreshness;
  gmnLastReviewDays: number | null;
  gmnLastUpdateLabel: string;
} {
  let latestReviewMs: number | null = null;
  if (reviews && reviews.length > 0) {
    for (const rev of reviews) {
      if (rev.publishTime) {
        const parsed = Date.parse(rev.publishTime);
        if (!Number.isNaN(parsed)) {
          if (latestReviewMs === null || parsed > latestReviewMs) {
            latestReviewMs = parsed;
          }
        }
      }
    }
  }

  const daysSinceLastReview =
    latestReviewMs !== null ? Math.max(0, Math.floor((nowMs - latestReviewMs) / 86_400_000)) : null;

  const photoLabel = photoCount >= 10 ? '10+ fotos' : photoCount > 0 ? `${photoCount} foto(s)` : 'Sem fotos na API';
  const hoursLabel = hasHours ? 'Horário ativo' : 'Sem horário';

  // Truly empty / unmaintained profile
  if (reviewCount === 0 && photoCount === 0 && !hasHours) {
    return {
      gmnFreshness: 'sem_atividade',
      gmnLastReviewDays: null,
      gmnLastUpdateLabel: 'Ficha incompleta (sem avaliações, fotos ou horários)',
    };
  }

  // Clearly active & well-maintained profile
  if (
    photoCount >= 3 &&
    hasHours &&
    ((daysSinceLastReview !== null && daysSinceLastReview <= 60) || reviewCount >= 35)
  ) {
    const recencyPart =
      daysSinceLastReview !== null && daysSinceLastReview <= 60
        ? daysSinceLastReview === 0
          ? 'Avaliação hoje'
          : `Atividade há ${daysSinceLastReview}d`
        : `${reviewCount} avaliações`;
    return {
      gmnFreshness: 'atualizada',
      gmnLastReviewDays: daysSinceLastReview,
      gmnLastUpdateLabel: `${recencyPart} · ${photoLabel} · ${hoursLabel}`,
    };
  }

  // Moderate profile: has photos or solid reviews or opening hours (never mislabel as empty!)
  if (
    photoCount >= 2 ||
    reviewCount >= 15 ||
    (hasHours && (photoCount >= 1 || reviewCount >= 5)) ||
    (daysSinceLastReview !== null && daysSinceLastReview <= 180)
  ) {
    const parts: string[] = [photoLabel];
    if (reviewCount > 0) {
      parts.push(`${reviewCount} aval.`);
    }
    if (!hasHours) {
      parts.push('Sem horário');
    } else if (daysSinceLastReview !== null && daysSinceLastReview > 180) {
      const months = Math.max(6, Math.round(daysSinceLastReview / 30));
      parts.push(`amostra de aval. há ~${months}m`);
    }
    return {
      gmnFreshness: 'moderada',
      gmnLastReviewDays: daysSinceLastReview,
      gmnLastUpdateLabel: parts.join(' · '),
    };
  }

  // Low completeness / genuinely stale profile
  const months =
    daysSinceLastReview !== null ? Math.max(6, Math.round(daysSinceLastReview / 30)) : null;
  const staleDetail = months ? `Última atividade há ~${months} meses` : 'Ficha com poucos dados';
  return {
    gmnFreshness: 'desatualizada',
    gmnLastReviewDays: daysSinceLastReview,
    gmnLastUpdateLabel: `${staleDetail} · ${photoLabel} · ${hoursLabel}`,
  };
}

/**
 * Evaluates live operating status (Open, Closing Soon <= 60m, Closed, Temporarily Closed, Permanently Closed)
 * using Places businessStatus + weekly periods + UTC offset.
 */
export function evaluateOperatingStatus(
  lead: Pick<Lead, 'businessStatus' | 'openingHours' | 'hasHours' | 'utcOffsetMinutes'>,
  nowMs: number = Date.now(),
): {
  state: LiveHoursState;
  label: string;
  detail: string | null;
} {
  if (lead.businessStatus === 'CLOSED_PERMANENTLY') {
    return {
      state: 'fechado_permanente',
      label: 'Fechado permanentemente',
      detail: 'Empresa marcada como encerrada no Google',
    };
  }

  if (lead.businessStatus === 'CLOSED_TEMPORARILY') {
    return {
      state: 'fechado_temporariamente',
      label: 'Fechado temporariamente',
      detail: 'Marcado como temporariamente fechado no GMN',
    };
  }

  const hours = lead.openingHours;
  const periods = hours?.periods;

  if (periods && periods.length > 0) {
    // 24/7 check: single period open day 0 00:00 with no close
    if (
      periods.length === 1 &&
      periods[0].open.day === 0 &&
      periods[0].open.hour === 0 &&
      periods[0].open.minute === 0 &&
      !periods[0].close
    ) {
      return {
        state: 'aberto',
        label: 'Aberto 24 horas',
        detail: 'Funcionamento contínuo',
      };
    }

    // Compute local day/minutes using business utcOffsetMinutes (default BRT -180 if unavailable)
    const offsetMin = typeof lead.utcOffsetMinutes === 'number' ? lead.utcOffsetMinutes : -180;
    const localDate = new Date(nowMs + offsetMin * 60_000);
    const currentDay = localDate.getUTCDay();
    const currentWeekMin = currentDay * 1440 + localDate.getUTCHours() * 60 + localDate.getUTCMinutes();
    const WEEK_MINS = 7 * 1440;

    const formatHm = (h: number, m: number) =>
      `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;

    let soonestOpenDelta = Number.POSITIVE_INFINITY;
    let soonestOpenLabel = '';

    for (const p of periods) {
      const openMin = p.open.day * 1440 + p.open.hour * 60 + p.open.minute;
      const closeMinRaw = p.close
        ? p.close.day * 1440 + p.close.hour * 60 + p.close.minute
        : openMin + 1440;
      const closeMin = closeMinRaw <= openMin ? closeMinRaw + WEEK_MINS : closeMinRaw;

      // Test currentWeekMin and currentWeekMin + WEEK_MINS for wrap-around windows
      for (const probe of [currentWeekMin, currentWeekMin + WEEK_MINS]) {
        if (probe >= openMin && probe < closeMin) {
          const minutesUntilClose = closeMin - probe;
          const closeStr = p.close ? formatHm(p.close.hour, p.close.minute) : '';
          if (minutesUntilClose <= 60) {
            return {
              state: 'fechando_em_breve',
              label: `Fecha em ${minutesUntilClose} min`,
              detail: closeStr ? `Encerra às ${closeStr}` : null,
            };
          }
          return {
            state: 'aberto',
            label: closeStr ? `Aberto · fecha às ${closeStr}` : 'Aberto agora',
            detail: closeStr ? `Atendimento até ${closeStr}` : null,
          };
        }
      }

      const deltaToOpen =
        openMin > currentWeekMin ? openMin - currentWeekMin : openMin + WEEK_MINS - currentWeekMin;
      if (deltaToOpen < soonestOpenDelta) {
        soonestOpenDelta = deltaToOpen;
        const dayNames = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
        const sameDay = p.open.day === currentDay && openMin > currentWeekMin;
        soonestOpenLabel = sameDay
          ? `Abre hoje às ${formatHm(p.open.hour, p.open.minute)}`
          : `Abre ${dayNames[p.open.day]} às ${formatHm(p.open.hour, p.open.minute)}`;
      }
    }

    return {
      state: 'fechado',
      label: 'Fechado agora',
      detail: soonestOpenLabel || null,
    };
  }

  // Fallback to openNow snapshot if periods weren't available
  if (typeof hours?.openNow === 'boolean') {
    if (hours.openNow && hours.nextCloseTime) {
      const diffMin = Math.round((Date.parse(hours.nextCloseTime) - nowMs) / 60_000);
      if (diffMin > 0 && diffMin <= 60) {
        return {
          state: 'fechando_em_breve',
          label: `Fecha em ${diffMin} min`,
          detail: 'Perto do encerramento',
        };
      }
    }
    return hours.openNow
      ? { state: 'aberto', label: 'Aberto agora', detail: null }
      : { state: 'fechado', label: 'Fechado agora', detail: null };
  }

  if (lead.hasHours || (hours?.weekdayDescriptions && hours.weekdayDescriptions.length > 0)) {
    return {
      state: 'sem_horario',
      label: 'Ver horários na ficha',
      detail: hours?.weekdayDescriptions?.[0] || null,
    };
  }

  return {
    state: 'sem_horario',
    label: 'Horário não informado',
    detail: null,
  };
}

export function getServiceModelLabel(model?: ServiceDeliveryModel): string {
  switch (model) {
    case 'fisico':
      return 'Espaço físico';
    case 'online_ou_domicilio':
      return 'Sem loja física (online / domicílio)';
    case 'hibrido':
      return 'Físico + Online';
    default:
      return 'Modelo não informado';
  }
}

export function recommendServices(input: {
  websiteStatus: WebsiteStatus;
  socialStatus: SocialStatus;
  gmnFreshness: GmnFreshness;
  rating: number | null;
  reviewCount: number;
}): ServiceNeed[] {
  const needs: ServiceNeed[] = [];

  if (input.websiteStatus === 'sem_site' || input.websiteStatus === 'apenas_rede_social') {
    needs.push('Site Institucional');
  }

  if (
    input.gmnFreshness === 'desatualizada' ||
    input.gmnFreshness === 'sem_atividade' ||
    input.gmnFreshness === 'moderada' ||
    input.reviewCount < 25 ||
    (input.rating !== null && input.rating < 4.3)
  ) {
    needs.push('Gestão de GMN');
  }

  if (input.socialStatus === 'ausente' || input.socialStatus === 'parcial' || input.socialStatus === 'nao_verificado') {
    needs.push('Redes Sociais');
  }

  if (input.websiteStatus === 'proprio' && input.gmnFreshness === 'atualizada') {
    needs.push('Tráfego Pago');
  }

  if (needs.length === 0) {
    needs.push('Automação WhatsApp');
  }

  return needs;
}

export function buildSuggestedWhatsAppMessage(
  lead: Pick<
    Lead,
    | 'name'
    | 'niche'
    | 'city'
    | 'websiteStatus'
    | 'socialStatus'
    | 'gmnFreshness'
    | 'reviewCount'
    | 'rating'
    | 'recommendedServices'
  >,
  tone: 'consultivo' | 'direto' | 'gmn' = 'consultivo',
): string {
  const gaps: string[] = [];
  if (lead.websiteStatus === 'sem_site') {
    gaps.push('a empresa ainda aparece sem site institucional na busca do Google');
  } else if (lead.websiteStatus === 'apenas_rede_social') {
    gaps.push('o link principal da ficha aponta apenas para rede social, sem um site próprio que converta no Google');
  }

  if (lead.gmnFreshness === 'desatualizada' || lead.gmnFreshness === 'sem_atividade') {
    gaps.push('a ficha do Google Meu Negócio está com poucas informações atualizadas');
  }

  if (lead.socialStatus === 'ausente') {
    gaps.push('não localizamos canais sociais vinculados com facilidade');
  }

  const gapSummary =
    gaps.length > 0
      ? `Notei que ${gaps.join(' e ')}.`
      : `Vi que vocês já têm ${lead.reviewCount} avaliações${lead.rating ? ` (nota ${lead.rating.toFixed(1)})` : ''}, mas há espaço para capturar mais clientes locais.`;

  if (tone === 'direto') {
    return (
      `Olá! Tudo bem? Encontrei a ${lead.name} no Google em ${lead.city}. ` +
      `${gapSummary} ` +
      `Ajudamos empresas de ${lead.niche} com ${lead.recommendedServices.slice(0, 2).join(' e ')} para gerar mais contatos no WhatsApp. ` +
      `Posso te enviar um diagnóstico rápido de 3 pontos sem compromisso?`
    );
  }

  if (tone === 'gmn') {
    return (
      `Olá, equipe da ${lead.name}! Estava analisando empresas de ${lead.niche} em ${lead.city} no Google Maps. ` +
      `${gapSummary} ` +
      `Hoje a maioria dos clientes decide pelo topo do mapa antes mesmo de ligar. ` +
      `Preparamos um checklist rápido para melhorar o posicionamento da ${lead.name} no Google Meu Negócio. Posso compartilhar por aqui?`
    );
  }

  return (
    `Olá! Tudo bem? Vi o perfil da ${lead.name} no Google Meu Negócio (${lead.city}). ` +
    `${gapSummary} ` +
    `Atuamos justamente otimizando a presença digital de negócios de ${lead.niche} (${lead.recommendedServices.join(', ')}) para transformar buscas locais em agendamentos e vendas. ` +
    `Se fizer sentido, podemos fazer uma conversa rápida de 15 min no Google Meet esta semana?`
  );
}

export function buildWhatsAppWebUrl(phone: string, message: string): string {
  const normalized = normalizeBrazilianPhoneToWhatsApp(phone);
  if (!normalized) return '';
  return `https://wa.me/${normalized}?text=${encodeURIComponent(message)}`;
}

export function checkDuplicateContactGuard(lead: Pick<Lead, 'stage' | 'contactCount' | 'lastContactedAt'>): {
  alreadyContacted: boolean;
  warningMessage: string | null;
} {
  if (lead.contactCount > 0 || lead.lastContactedAt !== null || lead.stage !== 'novo') {
    return {
      alreadyContacted: true,
      warningMessage: lead.lastContactedAt
        ? `Contato já registrado (${Math.max(1, lead.contactCount)}x). Evite enviar mensagem inicial repetida.`
        : 'Lead já avançado no funil. Verifique o histórico antes de disparar nova abordagem.',
    };
  }
  return { alreadyContacted: false, warningMessage: null };
}

export function analyzePlaceForLead(
  place: RawGooglePlace,
  meta: { niche: string; city: string; listId: string; assignedRep?: string },
): Lead {
  const phone = place.nationalPhoneNumber || place.internationalPhoneNumber || '';
  const whatsappNormalized = normalizeBrazilianPhoneToWhatsApp(
    place.internationalPhoneNumber || place.nationalPhoneNumber || '',
  );
  const { websiteStatus, extractedSocial } = classifyWebsite(place.websiteUri);
  const socialStatus: SocialStatus =
    Object.keys(extractedSocial).length > 0 ? evaluateSocialStatus(extractedSocial) : 'nao_verificado';

  const photoCount = place.photos?.length ?? 0;
  const rawHours = place.currentOpeningHours || place.regularOpeningHours;
  const openingHours: LeadOpeningHours | undefined = rawHours
    ? {
        openNow: rawHours.openNow,
        weekdayDescriptions: rawHours.weekdayDescriptions,
        periods: rawHours.periods,
        nextCloseTime: rawHours.nextCloseTime,
        nextOpenTime: rawHours.nextOpenTime,
      }
    : undefined;
  const hasHours = Boolean(
    openingHours?.weekdayDescriptions?.length || openingHours?.periods?.length,
  );
  const reviewCount = place.userRatingCount ?? 0;
  const rating = typeof place.rating === 'number' ? place.rating : null;

  const freshness = evaluateGmnFreshness(place.reviews, photoCount, hasHours, reviewCount);
  const recommendedServices = recommendServices({
    websiteStatus,
    socialStatus,
    gmnFreshness: freshness.gmnFreshness,
    rating,
    reviewCount,
  });

  const businessStatus: BusinessOperationalStatus =
    place.businessStatus === 'OPERATIONAL' ||
    place.businessStatus === 'CLOSED_TEMPORARILY' ||
    place.businessStatus === 'CLOSED_PERMANENTLY'
      ? place.businessStatus
      : 'UNKNOWN';

  const pureServiceAreaBusiness =
    typeof place.pureServiceAreaBusiness === 'boolean' ? place.pureServiceAreaBusiness : null;

  const serviceModel: ServiceDeliveryModel =
    pureServiceAreaBusiness === true
      ? 'online_ou_domicilio'
      : pureServiceAreaBusiness === false || Boolean(place.formattedAddress)
        ? 'fisico'
        : 'nao_informado';

  const placeId = place.id || `gmn_${Math.random().toString(36).slice(2, 10)}`;

  return {
    id: placeId,
    placeId: place.id,
    name: place.displayName?.text || 'Empresa sem nome',
    niche: meta.niche,
    segment: place.primaryTypeDisplayName?.text || meta.niche,
    city: meta.city,
    address: place.formattedAddress || 'Endereço não informado',
    phone,
    whatsappNormalized,
    website: place.websiteUri || null,
    websiteStatus,
    socialLinks: extractedSocial,
    socialStatus,
    gmnFreshness: freshness.gmnFreshness,
    gmnLastUpdateLabel: freshness.gmnLastUpdateLabel,
    gmnLastReviewDays: freshness.gmnLastReviewDays,
    rating,
    reviewCount,
    photoCount,
    hasHours,
    businessStatus,
    pureServiceAreaBusiness,
    serviceModel,
    openingHours,
    utcOffsetMinutes: typeof place.utcOffsetMinutes === 'number' ? place.utcOffsetMinutes : -180,
    googleMapsUri:
      place.googleMapsUri ||
      `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
        `${place.displayName?.text || ''} ${meta.city}`,
      )}`,
    location:
      place.location?.latitude !== undefined && place.location?.longitude !== undefined
        ? { lat: place.location.latitude, lng: place.location.longitude }
        : undefined,
    recommendedServices,
    stage: 'novo',
    lossReason: '',
    mandatoryObs: '',
    lastContactedAt: null,
    contactCount: 0,
    contactHistory: [],
    followUps: [],
    meets: [],
    notes: '',
    assignedRep: meta.assignedRep || 'Equipe Comercial',
    source: 'google_places',
    listId: meta.listId,
    createdAt: new Date().toISOString(),
  };
}

export function generateGoogleCalendarMeetUrl(params: {
  title: string;
  description: string;
  startIso: string;
  durationMinutes?: number;
}): string {
  const start = new Date(params.startIso);
  const durationMs = (params.durationMinutes ?? 30) * 60_000;
  const end = new Date(start.getTime() + durationMs);
  const fmt = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  const qs = new URLSearchParams({
    action: 'TEMPLATE',
    text: params.title,
    details: params.description,
    dates: `${fmt(start)}/${fmt(end)}`,
    add: 'conferencing',
  });
  return `https://calendar.google.com/calendar/render?${qs.toString()}`;
}

export function buildIcsInvite(params: {
  uid: string;
  title: string;
  description: string;
  meetUrl: string;
  startIso: string;
  durationMinutes?: number;
}): string {
  const start = new Date(params.startIso);
  const end = new Date(start.getTime() + (params.durationMinutes ?? 30) * 60_000);
  const fmt = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  const escapedDesc = `${params.description}\nLink da reunião: ${params.meetUrl}`.replace(/\n/g, '\\n');

  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//LeadRadar GMN//CRM//PT-BR',
    'BEGIN:VEVENT',
    `UID:${params.uid}@leadradar`,
    `DTSTAMP:${fmt(new Date())}`,
    `DTSTART:${fmt(start)}`,
    `DTEND:${fmt(end)}`,
    `SUMMARY:${params.title}`,
    `DESCRIPTION:${escapedDesc}`,
    `LOCATION:${params.meetUrl}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
}

export function leadsToCsv(leads: Lead[]): string {
  const headers = [
    'Empresa',
    'Responsavel',
    'Email',
    'Nicho',
    'Segmento',
    'Cidade',
    'Telefone',
    'Site',
    'Status Site',
    'Status Redes Sociais',
    'Instagram',
    'Facebook',
    'LinkedIn',
    'Atualizacao GMN',
    'Fotos GMN',
    'Status Horario',
    'Modelo Atendimento',
    'Nota',
    'Avaliacoes',
    'Servicos Recomendados',
    'Etapa Funil',
    'Motivo Perda',
    'OBS Obrigatoria',
    'Anotacoes',
    'Ultimo Contato',
    'Endereco',
    'Link GMN',
  ];

  const escapeCell = (val: unknown) => {
    const str = String(val ?? '').replace(/"/g, '""');
    return `"${str}"`;
  };

  const rows = leads.map((l) => {
    const hoursStatus = evaluateOperatingStatus(l);
    return [
      l.name,
      l.contactPerson || '',
      l.email || '',
      l.niche,
      l.segment,
      l.city,
      l.phone,
      l.website || '',
      l.websiteStatus,
      l.socialStatus,
      l.socialLinks.instagram || '',
      l.socialLinks.facebook || '',
      l.socialLinks.linkedin || '',
      l.gmnLastUpdateLabel,
      l.photoCount,
      hoursStatus.label,
      getServiceModelLabel(l.serviceModel),
      l.rating ?? '',
      l.reviewCount,
      l.recommendedServices.join(' | '),
      l.stage,
      l.lossReason || '',
      l.mandatoryObs || '',
      l.notes || '',
      l.lastContactedAt || '',
      l.address,
      l.googleMapsUri,
    ];
  });

  return [headers.map(escapeCell).join(','), ...rows.map((r) => r.map(escapeCell).join(','))].join('\n');
}
