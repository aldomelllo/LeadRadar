import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Lock,
  LogIn,
  ShieldCheck,
  UserPlus,
  XCircle,
} from 'lucide-react';
import type { UserProfilePublic } from '../types/lead';
import { validateStrongPassword, validateUsername } from '../utils/authUtils';

interface LoginGateScreenProps {
  onAuthenticated: (
    user: UserProfilePublic,
    token: string,
    storageInfo?: { storageMode?: string; isPersistent?: boolean },
  ) => void;
  logoutNotice?: string | null;
  initialHasProfiles?: boolean | null;
  initialStorageMode?: string | null;
}

export const LoginGateScreen: React.FC<LoginGateScreenProps> = ({
  onAuthenticated,
  logoutNotice,
  initialHasProfiles = null,
  initialStorageMode = null,
}) => {
  const [statusLoading, setStatusLoading] = useState(initialHasProfiles === null);
  const [hasProfiles, setHasProfiles] = useState(initialHasProfiles ?? true);
  const [storageMode, setStorageMode] = useState<string | null>(initialStorageMode);

  // Login fields
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');

  // First-run admin setup fields
  const [workspaceName, setWorkspaceName] = useState('Conta Principal');
  const [adminName, setAdminName] = useState('');
  const [adminUsername, setAdminUsername] = useState('');
  const [adminPassword, setAdminPassword] = useState('');

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pwdCheck = validateStrongPassword(adminPassword);

  useEffect(() => {
    if (initialHasProfiles !== null) {
      setHasProfiles(initialHasProfiles);
      setStorageMode(initialStorageMode);
      setStatusLoading(false);
      return;
    }

    let active = true;
    fetch('/api/auth/status', { credentials: 'same-origin' })
      .then((res) => (res.ok ? res.json() : { hasProfiles: true }))
      .then(
        (data: {
          hasProfiles?: boolean;
          currentUser?: UserProfilePublic | null;
          token?: string;
          storageMode?: string;
          isPersistent?: boolean;
        }) => {
          if (!active) return;
          if (data.currentUser && data.token) {
            onAuthenticated(data.currentUser, data.token, {
              storageMode: data.storageMode,
              isPersistent: data.isPersistent,
            });
            return;
          }
          setHasProfiles(Boolean(data.hasProfiles));
          setStorageMode(data.storageMode || null);
        },
      )
      .catch(() => {
        if (active) setHasProfiles(true);
      })
      .finally(() => {
        if (active) setStatusLoading(false);
      });

    return () => {
      active = false;
    };
  }, [initialHasProfiles, initialStorageMode, onAuthenticated]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setIsSubmitting(true);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: username.trim(),
          password,
        }),
      });
      const data = (await res.json()) as {
        token?: string;
        user?: UserProfilePublic;
        error?: string;
      };
      if (!res.ok || !data.token || !data.user) {
        setError(data.error || 'Usuário ou senha inválidos.');
        return;
      }
      setPassword('');
      onAuthenticated(data.user, data.token);
    } catch {
      setError('Erro de conexão com o servidor de autenticação.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleFirstRunAdminSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const userCheck = validateUsername(adminUsername);
    if (!userCheck.valid) {
      setError(userCheck.message || 'Usuário inválido.');
      return;
    }
    if (!pwdCheck.valid) {
      setError('A senha ainda não cumpre todos os requisitos de segurança.');
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await fetch('/api/auth/register', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workspaceName: workspaceName.trim() || 'Conta Principal',
          name: adminName.trim(),
          username: adminUsername.trim(),
          password: adminPassword,
          role: 'Administrador',
        }),
      });
      const data = (await res.json()) as {
        token?: string;
        user?: UserProfilePublic;
        error?: string;
      };
      if (!res.ok || !data.token || !data.user) {
        setError(data.error || 'Não foi possível configurar o Administrador inicial.');
        return;
      }
      setAdminPassword('');
      onAuthenticated(data.user, data.token);
    } catch {
      setError('Erro de conexão ao criar perfil de Administrador.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-slate-50 px-4 py-10 text-slate-900">
      <div className="w-full max-w-md space-y-5">
        {/* Brand Header */}
        <div className="text-center">
          <div className="mx-auto inline-flex h-12 w-12 items-center justify-center rounded-xl bg-slate-900 text-white shadow-sm">
            <Lock className="h-5 w-5" />
          </div>
          <h1 className="mt-3 font-display text-2xl font-bold tracking-tight text-slate-900">
            LeadRadar GMN
          </h1>
          <p className="mt-1 text-xs text-slate-500">
            Acesso restrito à equipe comercial · Prospecção GMN & CRM
          </p>
        </div>

        {storageMode === 'ephemeral' && (
          <div
            role="status"
            className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-950"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <div>
              <p className="font-bold">Servidor sem banco de dados conectado</p>
              <p className="mt-0.5 text-amber-900/90">
                Sua sessão fica salva neste navegador, mas em modo serverless temporário da Vercel o servidor reinicia usuários ao esfriar. Conecte o banco de dados para persistência permanente em nuvem.
              </p>
            </div>
          </div>
        )}

        {logoutNotice && (
          <div
            role="status"
            className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-center text-xs font-medium text-blue-900"
          >
            {logoutNotice}
          </div>
        )}

        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          {statusLoading ? (
            <div className="flex flex-col items-center justify-center gap-2 py-8 text-xs text-slate-500">
              <Loader2 className="h-5 w-5 animate-spin text-slate-700" />
              <span>Verificando acesso...</span>
            </div>
          ) : !hasProfiles ? (
            <form onSubmit={handleFirstRunAdminSetup} className="space-y-4">
              <div className="flex items-start gap-2.5 rounded-lg border border-blue-200 bg-blue-50/70 p-3 text-xs text-blue-950">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-blue-700" />
                <div>
                  <p className="font-bold">Primeiro Acesso — Criar Administrador Principal</p>
                  <p className="mt-0.5 text-blue-900/80">
                    Crie o perfil Administrador da plataforma. Depois, você poderá criar usuários da sua equipe e também contas separadas para novos clientes.
                  </p>
                </div>
              </div>

              <div>
                <label htmlFor="setup-workspace-name" className="block text-xs font-semibold text-slate-700">
                  Nome da sua empresa / conta
                </label>
                <input
                  id="setup-workspace-name"
                  type="text"
                  value={workspaceName}
                  onChange={(e) => setWorkspaceName(e.target.value)}
                  placeholder="Ex.: Agência LeadRadar"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="setup-admin-name" className="block text-xs font-semibold text-slate-700">
                  Nome completo *
                </label>
                <input
                  id="setup-admin-name"
                  type="text"
                  value={adminName}
                  onChange={(e) => setAdminName(e.target.value)}
                  placeholder="Ex.: Aldo Melo"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  required
                />
              </div>

              <div>
                <label htmlFor="setup-admin-username" className="block text-xs font-semibold text-slate-700">
                  Usuário de acesso *
                </label>
                <input
                  id="setup-admin-username"
                  type="text"
                  autoComplete="username"
                  value={adminUsername}
                  onChange={(e) => setAdminUsername(e.target.value)}
                  placeholder="ex.: aldo.melo"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  required
                />
              </div>

              <div>
                <label htmlFor="setup-admin-password" className="block text-xs font-semibold text-slate-700">
                  Senha segura *
                </label>
                <input
                  id="setup-admin-password"
                  type="password"
                  autoComplete="new-password"
                  value={adminPassword}
                  onChange={(e) => setAdminPassword(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  required
                />
                <ul className="mt-2 grid grid-cols-1 gap-1 text-[11px] sm:grid-cols-2">
                  {[
                    { ok: pwdCheck.checks.minLength, label: 'Mínimo 8 caracteres' },
                    { ok: pwdCheck.checks.hasUpper, label: '1 letra maiúscula (A-Z)' },
                    { ok: pwdCheck.checks.hasLower, label: '1 letra minúscula (a-z)' },
                    { ok: pwdCheck.checks.hasNumber, label: '1 número (0-9)' },
                    { ok: pwdCheck.checks.hasSymbol, label: '1 símbolo (!@#$%...)' },
                  ].map((rule) => (
                    <li
                      key={rule.label}
                      className={`flex items-center gap-1 ${
                        rule.ok ? 'text-emerald-700' : 'text-slate-500'
                      }`}
                    >
                      {rule.ok ? (
                        <CheckCircle2 className="h-3 w-3 shrink-0" />
                      ) : (
                        <XCircle className="h-3 w-3 shrink-0" />
                      )}
                      <span>{rule.label}</span>
                    </li>
                  ))}
                </ul>
              </div>

              {error && (
                <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-800">
                  {error}
                </p>
              )}

              <button
                type="submit"
                disabled={isSubmitting || !pwdCheck.valid}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isSubmitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserPlus className="h-4 w-4" />}
                {isSubmitting ? 'Configurando...' : 'Criar Administrador e Entrar'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <h2 className="text-base font-bold text-slate-900">Entrar na Plataforma</h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Informe seu usuário e senha para liberar o acesso ao CRM conforme as permissões do seu perfil.
                </p>
              </div>

              <div>
                <label htmlFor="gate-username" className="block text-xs font-semibold text-slate-700">
                  Usuário
                </label>
                <input
                  id="gate-username"
                  type="text"
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="seu.usuario"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  required
                />
              </div>

              <div>
                <label htmlFor="gate-password" className="block text-xs font-semibold text-slate-700">
                  Senha
                </label>
                <input
                  id="gate-password"
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  required
                />
              </div>

              {error && (
                <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-800">
                  {error}
                </p>
              )}

              <button
                type="submit"
                disabled={isSubmitting}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-slate-800 disabled:opacity-60"
              >
                {isSubmitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <LogIn className="h-4 w-4" />}
                {isSubmitting ? 'Autenticando...' : 'Entrar'}
              </button>

              <p className="border-t border-slate-100 pt-3 text-center text-[11px] text-slate-500">
                Precisa de um novo acesso? Solicite ao Administrador da equipe na área de Permissões.
              </p>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
