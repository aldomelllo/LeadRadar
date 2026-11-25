export type FunnelStage =
  | 'novo'
  | 'mensagem_enviada'
  | 'em_negociacao'
  | 'meet_agendado'
  | 'fechado'
  | 'perdido';

export type WebsiteStatus = 'proprio' | 'apenas_rede_social' | 'sem_site';

export type SocialStatus = 'ativo' | 'parcial' | 'ausente' | 'nao_verificado';

export type GmnFreshness = 'atualizada' | 'moderada' | 'desatualizada' | 'sem_atividade';

export type ServiceNeed =
  | 'Site Institucional'
  | 'Gestão de GMN'
  | 'Redes Sociais'
  | 'Tráfego Pago'
  | 'Automação WhatsApp';

export type BusinessOperationalStatus =
  | 'OPERATIONAL'
  | 'CLOSED_TEMPORARILY'
  | 'CLOSED_PERMANENTLY'
  | 'UNKNOWN';

export type ServiceDeliveryModel =
  | 'fisico'
  | 'online_ou_domicilio'
  | 'hibrido'
  | 'nao_informado';

export type LiveHoursState =
  | 'aberto'
  | 'fechando_em_breve'
  | 'fechado'
  | 'fechado_temporariamente'
  | 'fechado_permanente'
  | 'sem_horario';

export interface OpeningHourPeriod {
  open: { day: number; hour: number; minute: number };
  close?: { day: number; hour: number; minute: number };
}

export interface LeadOpeningHours {
  openNow?: boolean;
  weekdayDescriptions?: string[];
  periods?: OpeningHourPeriod[];
  nextCloseTime?: string;
  nextOpenTime?: string;
}

export interface SocialLinks {
  instagram?: string;
  facebook?: string;
  linkedin?: string;
}

export interface ContactLog {
  id: string;
  channel: 'whatsapp' | 'ligacao' | 'meet' | 'nota';
  messagePreview: string;
  createdAt: string;
  author: string;
}

export interface FollowUpItem {
  id: string;
  leadId: string;
  leadName: string;
  phone: string;
  dueAt: string;
  type: 'whatsapp' | 'ligacao' | 'meet' | 'proposta';
  note: string;
  completed: boolean;
  createdAt: string;
}

export interface MeetSession {
  id: string;
  title: string;
  meetUrl: string;
  scheduledFor: string;
  createdAt: string;
  calendarEventUrl: string;
}

export interface Lead {
  id: string;
  placeId?: string;
  name: string;
  contactPerson?: string;
  email?: string;
  niche: string;
  segment: string;
  city: string;
  address: string;
  phone: string;
  whatsappNormalized: string;
  website: string | null;
  websiteStatus: WebsiteStatus;
  socialLinks: SocialLinks;
  socialStatus: SocialStatus;
  gmnFreshness: GmnFreshness;
  gmnLastUpdateLabel: string;
  gmnLastReviewDays: number | null;
  rating: number | null;
  reviewCount: number;
  photoCount: number;
  hasHours: boolean;
  businessStatus?: BusinessOperationalStatus;
  pureServiceAreaBusiness?: boolean | null;
  serviceModel?: ServiceDeliveryModel;
  openingHours?: LeadOpeningHours;
  utcOffsetMinutes?: number | null;
  googleMapsUri: string;
  location?: { lat: number; lng: number };
  recommendedServices: ServiceNeed[];
  stage: FunnelStage;
  lossReason?: string;
  mandatoryObs?: string;
  lastContactedAt: string | null;
  contactCount: number;
  contactHistory: ContactLog[];
  followUps: FollowUpItem[];
  meets: MeetSession[];
  notes: string;
  assignedRep: string;
  source: 'google_places' | 'lista_pronta' | 'manual';
  listId: string;
  createdAt: string;
}

export interface LeadList {
  id: string;
  name: string;
  niche: string;
  city: string;
  description: string;
  createdAt: string;
  source: 'google_places' | 'lista_pronta';
}

export interface ArgumentEntry {
  id: string;
  niche: string;
  topic: string;
  head: string;
  summary: string;
  sourceLink: string;
  createdAt: string;
  updatedAt: string;
  source: 'manual' | 'pesquisa_aprovada';
}

export interface ArgumentCandidate {
  id: string;
  niche: string;
  topic: string;
  head: string;
  summary: string;
  sourceLink: string;
}

export type AppSectionId =
  | 'prospeccao'
  | 'contatos'
  | 'funil'
  | 'followups'
  | 'argumentos'
  | 'listas'
  | 'relatorios'
  | 'perfil';

export interface UserPermissions {
  prospeccao: boolean;
  contatos: boolean;
  funil: boolean;
  followups: boolean;
  argumentos: boolean;
  listas: boolean;
  relatorios: boolean;
  novaColeta: boolean;
  excluirListas: boolean;
  exportarBackup: boolean;
  pesquisarArgumentosIa: boolean;
  gerenciarEquipe: boolean;
}

export interface WorkspaceSummary {
  id: string;
  name: string;
  createdAt: string;
  isPlatformDefault?: boolean;
  userCount?: number;
  adminUsername?: string | null;
}

export interface UserProfilePublic {
  id: string;
  name: string;
  username: string;
  role: string;
  permissions: UserPermissions;
  createdAt: string;
  workspaceId?: string;
  workspaceName?: string;
  isPlatformOwner?: boolean;
}

export interface RawGooglePlace {
  id?: string;
  displayName?: { text?: string; languageCode?: string };
  formattedAddress?: string;
  nationalPhoneNumber?: string;
  internationalPhoneNumber?: string;
  websiteUri?: string;
  rating?: number;
  userRatingCount?: number;
  googleMapsUri?: string;
  location?: { latitude?: number; longitude?: number };
  regularOpeningHours?: {
    openNow?: boolean;
    weekdayDescriptions?: string[];
    periods?: OpeningHourPeriod[];
    nextCloseTime?: string;
    nextOpenTime?: string;
  };
  currentOpeningHours?: {
    openNow?: boolean;
    weekdayDescriptions?: string[];
    periods?: OpeningHourPeriod[];
    nextCloseTime?: string;
    nextOpenTime?: string;
  };
  utcOffsetMinutes?: number;
  pureServiceAreaBusiness?: boolean;
  photos?: Array<{ name?: string }>;
  reviews?: Array<{ publishTime?: string; relativePublishTimeDescription?: string }>;
  businessStatus?: string;
  primaryTypeDisplayName?: { text?: string };
}
