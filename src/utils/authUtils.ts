import type { AppSectionId, UserPermissions, UserProfilePublic } from '../types/lead.ts';

export interface PasswordCheckResult {
  valid: boolean;
  checks: {
    minLength: boolean;
    hasUpper: boolean;
    hasLower: boolean;
    hasNumber: boolean;
    hasSymbol: boolean;
  };
  message: string | null;
}

export const PERMISSION_DEFINITIONS: Array<{
  key: keyof UserPermissions;
  label: string;
  description: string;
  group: 'telas' | 'acoes';
}> = [
  {
    key: 'prospeccao',
    label: 'Prospecção GMN',
    description: 'Ver tabela/mapa de leads coletados e filtrar oportunidades',
    group: 'telas',
  },
  {
    key: 'contatos',
    label: 'Contatos CRM',
    description: 'Visualizar, editar telefones/sites e cadastrar contatos manuais',
    group: 'telas',
  },
  {
    key: 'funil',
    label: 'Funil CRM',
    description: 'Mover leads entre etapas comerciais e registrar abordagens',
    group: 'telas',
  },
  {
    key: 'followups',
    label: 'Follow-ups',
    description: 'Visualizar e concluir lembretes de retorno agendados',
    group: 'telas',
  },
  {
    key: 'argumentos',
    label: 'Base de Argumentos / FAQ',
    description: 'Consultar e usar argumentos aprovados por nicho',
    group: 'telas',
  },
  {
    key: 'listas',
    label: 'Listas Pré-Prontas',
    description: 'Acessar listas segmentadas por nicho e região',
    group: 'telas',
  },
  {
    key: 'relatorios',
    label: 'Relatórios & Auditoria',
    description: 'Ver métricas do funil e auditoria de leads perdidos (OBS)',
    group: 'telas',
  },
  {
    key: 'novaColeta',
    label: 'Nova Coleta GMN',
    description: 'Executar novas varreduras pagas na API do Google Meu Negócio',
    group: 'acoes',
  },
  {
    key: 'excluirListas',
    label: 'Excluir Listas',
    description: 'Remover listas criadas da base de prospecção',
    group: 'acoes',
  },
  {
    key: 'exportarBackup',
    label: 'Exportar CSV / Backup JSON',
    description: 'Baixar planilhas da base completa e importar/exportar backups',
    group: 'acoes',
  },
  {
    key: 'pesquisarArgumentosIa',
    label: 'Pesquisar Argumentos (IA)',
    description: 'Disparar buscas com IA para curar novos argumentos no FAQ',
    group: 'acoes',
  },
  {
    key: 'gerenciarEquipe',
    label: 'Gerenciar Equipe e Permissões',
    description: 'Criar perfis, alterar permissões de usuários e remover contas',
    group: 'acoes',
  },
];

export const ADMIN_PERMISSIONS: UserPermissions = {
  prospeccao: true,
  contatos: true,
  funil: true,
  followups: true,
  argumentos: true,
  listas: true,
  relatorios: true,
  novaColeta: true,
  excluirListas: true,
  exportarBackup: true,
  pesquisarArgumentosIa: true,
  gerenciarEquipe: true,
};

export const DEFAULT_SELLER_PERMISSIONS: UserPermissions = {
  prospeccao: true,
  contatos: true,
  funil: true,
  followups: true,
  argumentos: true,
  listas: true,
  relatorios: false,
  novaColeta: false,
  excluirListas: false,
  exportarBackup: false,
  pesquisarArgumentosIa: false,
  gerenciarEquipe: false,
};

export function isAdminRole(role?: string | null): boolean {
  return (role || '').trim().toLowerCase() === 'administrador';
}

export function getDefaultPermissionsForRole(role: string): UserPermissions {
  return isAdminRole(role) ? { ...ADMIN_PERMISSIONS } : { ...DEFAULT_SELLER_PERMISSIONS };
}

export function normalizePermissions(
  raw: Partial<UserPermissions> | undefined | null,
  role: string,
): UserPermissions {
  if (isAdminRole(role)) {
    return { ...ADMIN_PERMISSIONS };
  }
  const base = { ...DEFAULT_SELLER_PERMISSIONS };
  if (!raw || typeof raw !== 'object') {
    return base;
  }
  const result: UserPermissions = { ...base };
  for (const def of PERMISSION_DEFINITIONS) {
    if (def.key === 'gerenciarEquipe') {
      result.gerenciarEquipe = false;
      continue;
    }
    if (typeof raw[def.key] === 'boolean') {
      result[def.key] = raw[def.key] as boolean;
    }
  }
  return result;
}

export function canAccessSection(
  user: UserProfilePublic | null,
  section: AppSectionId,
): boolean {
  if (!user) return false;
  if (section === 'perfil') return true;
  if (isAdminRole(user.role)) return true;
  return Boolean(user.permissions?.[section]);
}

export function getFirstAllowedSection(user: UserProfilePublic | null): AppSectionId {
  if (!user) return 'perfil';
  const order: AppSectionId[] = [
    'prospeccao',
    'contatos',
    'funil',
    'followups',
    'argumentos',
    'listas',
    'relatorios',
    'perfil',
  ];
  for (const sec of order) {
    if (canAccessSection(user, sec)) return sec;
  }
  return 'perfil';
}

export function validateStrongPassword(password: string): PasswordCheckResult {
  const checks = {
    minLength: password.length >= 8,
    hasUpper: /[A-Z]/.test(password),
    hasLower: /[a-z]/.test(password),
    hasNumber: /\d/.test(password),
    hasSymbol: /[^A-Za-z0-9]/.test(password),
  };

  const valid =
    checks.minLength &&
    checks.hasUpper &&
    checks.hasLower &&
    checks.hasNumber &&
    checks.hasSymbol;

  if (valid) {
    return { valid: true, checks, message: null };
  }

  return {
    valid: false,
    checks,
    message:
      'A senha deve ter no mínimo 8 caracteres, incluindo letra maiúscula, minúscula, número e caractere especial.',
  };
}

export function normalizeUsername(raw: string): string {
  return raw.trim().toLowerCase();
}

export function validateUsername(raw: string): { valid: boolean; message: string | null } {
  const clean = normalizeUsername(raw);
  if (clean.length < 3 || clean.length > 48) {
    return { valid: false, message: 'O usuário deve ter entre 3 e 48 caracteres.' };
  }
  if (!/^[a-z0-9._@-]+$/.test(clean)) {
    return {
      valid: false,
      message: 'Use apenas letras, números e os caracteres . _ @ - no usuário.',
    };
  }
  return { valid: true, message: null };
}
