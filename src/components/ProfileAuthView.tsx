import React, { useEffect, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  Database,
  KeyRound,
  Lock,
  LogOut,
  Plus,
  Save,
  Shield,
  ShieldCheck,
  Sliders,
  Trash2,
  UserPlus,
  Users,
  XCircle,
} from 'lucide-react';
import type { UserPermissions, UserProfilePublic, WorkspaceSummary } from '../types/lead';
import {
  ADMIN_PERMISSIONS,
  DEFAULT_SELLER_PERMISSIONS,
  PERMISSION_DEFINITIONS,
  getDefaultPermissionsForRole,
  isAdminRole,
  validateStrongPassword,
  validateUsername,
} from '../utils/authUtils';

interface ProfileAuthViewProps {
  currentUser: UserProfilePublic;
  authToken: string;
  storageMode?: string | null;
  isPersistent?: boolean;
  onLogout: () => void;
}

export const ProfileAuthView: React.FC<ProfileAuthViewProps> = ({
  currentUser,
  authToken,
  storageMode = null,
  isPersistent = true,
  onLogout,
}) => {
  const userIsAdmin = isAdminRole(currentUser.role);
  const isPlatformOwner = Boolean(currentUser.isPlatformOwner);
  const [profiles, setProfiles] = useState<UserProfilePublic[]>([]);
  const [workspaces, setWorkspaces] = useState<WorkspaceSummary[]>([]);

  // Create separate client workspace state (Platform Owner only)
  const [clientWsName, setClientWsName] = useState('');
  const [clientAdminName, setClientAdminName] = useState('');
  const [clientUsername, setClientUsername] = useState('');
  const [clientPassword, setClientPassword] = useState('');
  const [clientIncludeSamples, setClientIncludeSamples] = useState(false);
  const [creatingClient, setCreatingClient] = useState(false);
  const [confirmDeleteWsId, setConfirmDeleteWsId] = useState<string | null>(null);

  // Create team member state (Admin only)
  const [regName, setRegName] = useState('');
  const [regUsername, setRegUsername] = useState('');
  const [regRole, setRegRole] = useState<'Administrador' | 'Vendedor'>('Vendedor');
  const [regPassword, setRegPassword] = useState('');
  const [regPermissions, setRegPermissions] = useState<UserPermissions>({
    ...DEFAULT_SELLER_PERMISSIONS,
  });

  // Permissions editor for existing users (Admin only)
  const [editingPermsUserId, setEditingPermsUserId] = useState<string | null>(null);
  const [draftRole, setDraftRole] = useState<'Administrador' | 'Vendedor'>('Vendedor');
  const [draftPermissions, setDraftPermissions] = useState<UserPermissions>({
    ...DEFAULT_SELLER_PERMISSIONS,
  });
  const [savingPerms, setSavingPerms] = useState(false);

  // Change password form
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');

  const [isLoading, setIsLoading] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'error' | 'success'; text: string } | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const regPwdCheck = validateStrongPassword(regPassword);
  const newPwdCheck = validateStrongPassword(newPassword);
  const clientPwdCheck = validateStrongPassword(clientPassword);

  const telaDefs = PERMISSION_DEFINITIONS.filter((d) => d.group === 'telas');
  const acaoDefs = PERMISSION_DEFINITIONS.filter(
    (d) => d.group === 'acoes' && d.key !== 'gerenciarEquipe',
  );

  const loadProfiles = async () => {
    if (!userIsAdmin) return;
    try {
      const res = await fetch('/api/auth/profiles', {
        credentials: 'same-origin',
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (res.ok) {
        const data = (await res.json()) as { profiles: UserProfilePublic[] };
        setProfiles(data.profiles || []);
      }
    } catch {
      // ignore
    }
  };

  const loadWorkspaces = async () => {
    if (!isPlatformOwner) return;
    try {
      const res = await fetch('/api/workspaces', {
        credentials: 'same-origin',
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (res.ok) {
        const data = (await res.json()) as { workspaces: WorkspaceSummary[] };
        setWorkspaces(data.workspaces || []);
      }
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    loadProfiles();
    loadWorkspaces();
  }, [authToken, userIsAdmin, isPlatformOwner]);

  const handleCreateClientWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    const userCheck = validateUsername(clientUsername);
    if (!userCheck.valid) {
      setFeedback({ type: 'error', text: userCheck.message || 'Usuário inválido.' });
      return;
    }
    if (!clientPwdCheck.valid) {
      setFeedback({
        type: 'error',
        text: 'A senha da conta do cliente ainda não cumpre todos os requisitos de segurança.',
      });
      return;
    }

    setCreatingClient(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/workspaces', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          workspaceName: clientWsName.trim(),
          adminName: clientAdminName.trim(),
          username: clientUsername.trim(),
          password: clientPassword,
          includeSampleData: clientIncludeSamples,
        }),
      });
      const data = (await res.json()) as {
        workspace?: WorkspaceSummary;
        adminUser?: UserProfilePublic;
        error?: string;
      };
      if (!res.ok || !data.workspace) {
        setFeedback({ type: 'error', text: data.error || 'Não foi possível criar a conta do cliente.' });
        return;
      }

      setClientWsName('');
      setClientAdminName('');
      setClientUsername('');
      setClientPassword('');
      setClientIncludeSamples(false);
      setFeedback({
        type: 'success',
        text: `Conta separada "${data.workspace.name}" criada! Acesso do cliente: @${data.adminUser?.username || ''}. Os leads e dados são 100% isolados.`,
      });
      await loadWorkspaces();
    } catch {
      setFeedback({ type: 'error', text: 'Erro de conexão ao criar conta de cliente.' });
    } finally {
      setCreatingClient(false);
    }
  };

  const handleDeleteWorkspace = async (workspaceId: string) => {
    setFeedback(null);
    try {
      const res = await fetch(`/api/workspaces/${encodeURIComponent(workspaceId)}`, {
        method: 'DELETE',
        credentials: 'same-origin',
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok) {
        setFeedback({ type: 'error', text: data.error || 'Erro ao excluir conta de cliente.' });
        return;
      }
      setConfirmDeleteWsId(null);
      setFeedback({ type: 'success', text: 'Conta de cliente removida com sucesso.' });
      await loadWorkspaces();
    } catch {
      setFeedback({ type: 'error', text: 'Erro de conexão ao excluir conta de cliente.' });
    }
  };

  const handleRegRoleChange = (nextRole: 'Administrador' | 'Vendedor') => {
    setRegRole(nextRole);
    setRegPermissions(getDefaultPermissionsForRole(nextRole));
  };

  const handleCreateTeamUser = async (e: React.FormEvent) => {
    e.preventDefault();
    const userCheck = validateUsername(regUsername);
    if (!userCheck.valid) {
      setFeedback({ type: 'error', text: userCheck.message || 'Usuário inválido.' });
      return;
    }
    if (!regPwdCheck.valid) {
      setFeedback({ type: 'error', text: 'A senha ainda não cumpre todos os requisitos de segurança.' });
      return;
    }

    setIsLoading(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/auth/register', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          name: regName.trim(),
          username: regUsername.trim(),
          password: regPassword,
          role: regRole,
          permissions: regRole === 'Administrador' ? ADMIN_PERMISSIONS : regPermissions,
        }),
      });
      const data = (await res.json()) as { user?: UserProfilePublic; error?: string };
      if (!res.ok || !data.user) {
        setFeedback({ type: 'error', text: data.error || 'Não foi possível criar o perfil.' });
        return;
      }

      setRegName('');
      setRegUsername('');
      setRegPassword('');
      setRegRole('Vendedor');
      setRegPermissions({ ...DEFAULT_SELLER_PERMISSIONS });
      setFeedback({
        type: 'success',
        text: `Perfil "${data.user.name}" (@${data.user.username}) criado com as permissões definidas.`,
      });
      await loadProfiles();
    } catch {
      setFeedback({ type: 'error', text: 'Erro de conexão ao cadastrar perfil.' });
    } finally {
      setIsLoading(false);
    }
  };

  const openPermissionsEditor = (profile: UserProfilePublic) => {
    setEditingPermsUserId(profile.id);
    const nextRole = isAdminRole(profile.role) ? 'Administrador' : 'Vendedor';
    setDraftRole(nextRole);
    setDraftPermissions({ ...profile.permissions });
    setFeedback(null);
  };

  const handleSavePermissions = async (profileId: string) => {
    setSavingPerms(true);
    setFeedback(null);
    try {
      const res = await fetch(
        `/api/auth/profiles/${encodeURIComponent(profileId)}/permissions`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`,
          },
          body: JSON.stringify({
            role: draftRole,
            permissions: draftRole === 'Administrador' ? ADMIN_PERMISSIONS : draftPermissions,
          }),
        },
      );
      const data = (await res.json()) as {
        ok?: boolean;
        user?: UserProfilePublic;
        profiles?: UserProfilePublic[];
        error?: string;
      };
      if (!res.ok) {
        setFeedback({ type: 'error', text: data.error || 'Falha ao salvar permissões.' });
        return;
      }
      if (Array.isArray(data.profiles)) {
        setProfiles(data.profiles);
      } else {
        await loadProfiles();
      }
      setEditingPermsUserId(null);
      setFeedback({
        type: 'success',
        text: `Permissões de ${data.user?.name || 'usuário'} atualizadas com sucesso!`,
      });
    } catch {
      setFeedback({ type: 'error', text: 'Erro de conexão ao salvar permissões.' });
    } finally {
      setSavingPerms(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPwdCheck.valid) {
      setFeedback({ type: 'error', text: 'A nova senha precisa atender a todos os critérios de segurança.' });
      return;
    }

    setIsLoading(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/auth/change-password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok) {
        setFeedback({ type: 'error', text: data.error || 'Não foi possível alterar a senha.' });
        return;
      }
      setCurrentPassword('');
      setNewPassword('');
      setFeedback({ type: 'success', text: 'Senha alterada com sucesso!' });
    } catch {
      setFeedback({ type: 'error', text: 'Erro de conexão ao alterar senha.' });
    } finally {
      setIsLoading(false);
    }
  };

  const handleDeleteProfile = async (profileId: string) => {
    setFeedback(null);
    try {
      const res = await fetch(`/api/auth/profiles/${encodeURIComponent(profileId)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const data = (await res.json()) as { ok?: boolean; profiles?: UserProfilePublic[]; error?: string };
      if (!res.ok) {
        setFeedback({ type: 'error', text: data.error || 'Erro ao excluir perfil.' });
        return;
      }
      setConfirmDeleteId(null);
      if (editingPermsUserId === profileId) setEditingPermsUserId(null);
      if (Array.isArray(data.profiles)) setProfiles(data.profiles);
      else await loadProfiles();
      setFeedback({ type: 'success', text: 'Perfil removido da equipe.' });
    } catch {
      setFeedback({ type: 'error', text: 'Erro de conexão ao remover perfil.' });
    }
  };

  const renderPasswordRules = (check: ReturnType<typeof validateStrongPassword>) => (
    <ul className="mt-2 grid grid-cols-1 gap-1 text-[11px] sm:grid-cols-2">
      {[
        { ok: check.checks.minLength, label: 'Mínimo 8 caracteres' },
        { ok: check.checks.hasUpper, label: '1 letra maiúscula (A-Z)' },
        { ok: check.checks.hasLower, label: '1 letra minúscula (a-z)' },
        { ok: check.checks.hasNumber, label: '1 número (0-9)' },
        { ok: check.checks.hasSymbol, label: '1 símbolo (!@#$%...)' },
      ].map((rule) => (
        <li
          key={rule.label}
          className={`flex items-center gap-1 ${rule.ok ? 'text-emerald-700' : 'text-slate-500'}`}
        >
          {rule.ok ? <CheckCircle2 className="h-3 w-3 shrink-0" /> : <XCircle className="h-3 w-3 shrink-0" />}
          <span>{rule.label}</span>
        </li>
      ))}
    </ul>
  );

  const countEnabledScreens = (perms: UserPermissions) =>
    telaDefs.filter((d) => perms[d.key]).length;

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      {feedback && (
        <div
          role={feedback.type === 'error' ? 'alert' : 'status'}
          className={`rounded-lg border px-4 py-3 text-xs font-medium ${
            feedback.type === 'error'
              ? 'border-red-200 bg-red-50 text-red-900'
              : 'border-emerald-200 bg-emerald-50 text-emerald-900'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Active Profile Banner */}
      <section className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-slate-900 text-sm font-bold text-white">
            {currentUser.name.slice(0, 2).toUpperCase()}
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-bold text-slate-900">{currentUser.name}</h2>
              <span
                className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                  userIsAdmin
                    ? 'bg-blue-50 text-blue-800 border border-blue-200'
                    : 'bg-slate-100 text-slate-700 border border-slate-200'
                }`}
              >
                {isPlatformOwner ? 'Admin Principal (Plataforma)' : currentUser.role}
              </span>
              {currentUser.workspaceName && (
                <span className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                  <Building2 className="h-3 w-3 text-slate-500" />
                  {currentUser.workspaceName}
                </span>
              )}
              {storageMode && (
                <span
                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                    isPersistent
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : 'border-amber-200 bg-amber-50 text-amber-900'
                  }`}
                >
                  <Database className="h-3 w-3" />
                  {isPersistent ? 'Armazenamento persistente' : 'Modo temporário (sem banco)'}
                </span>
              )}
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              @{currentUser.username} ·{' '}
              {userIsAdmin
                ? 'Acesso total a todas as telas, relatórios e permissões desta conta'
                : `${countEnabledScreens(currentUser.permissions)} de ${telaDefs.length} telas liberadas`}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onLogout}
          className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-white px-3.5 py-2 text-xs font-semibold text-red-700 hover:bg-red-50"
        >
          <LogOut className="h-3.5 w-3.5" />
          Sair e Bloquear Tela
        </button>
      </section>

      {/* Non-Admin View: Read-only Permissions + Change Password */}
      {!userIsAdmin && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <section className="rounded-xl border border-slate-200 bg-white p-5">
            <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <Shield className="h-4 w-4 text-slate-500" />
              Minhas Permissões Ativas
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              Definidas pelo Administrador da sua equipe.
            </p>
            <ul className="mt-3 space-y-2 text-xs">
              {PERMISSION_DEFINITIONS.filter((d) => d.key !== 'gerenciarEquipe').map((def) => {
                const allowed = Boolean(currentUser.permissions[def.key]);
                return (
                  <li
                    key={def.key}
                    className="flex items-center justify-between rounded-lg border border-slate-100 bg-slate-50 px-3 py-2"
                  >
                    <span className="font-medium text-slate-800">{def.label}</span>
                    {allowed ? (
                      <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                        <CheckCircle2 className="h-3.5 w-3.5" /> Liberado
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-slate-400">
                        <Lock className="h-3.5 w-3.5" /> Restrito
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-5">
            <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <KeyRound className="h-4 w-4 text-slate-500" />
              Alterar Minha Senha
            </h3>
            <form onSubmit={handleChangePassword} className="mt-4 space-y-3">
              <div>
                <label htmlFor="pwd-current" className="block text-xs font-semibold text-slate-700">
                  Senha atual
                </label>
                <input
                  id="pwd-current"
                  type="password"
                  autoComplete="current-password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                  required
                />
              </div>
              <div>
                <label htmlFor="pwd-new" className="block text-xs font-semibold text-slate-700">
                  Nova senha segura
                </label>
                <input
                  id="pwd-new"
                  type="password"
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                  required
                />
                {renderPasswordRules(newPwdCheck)}
              </div>
              <button
                type="submit"
                disabled={isLoading || !newPwdCheck.valid}
                className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                Atualizar Senha
              </button>
            </form>
          </section>
        </div>
      )}

      {/* Admin View: Permissions Matrix + Create Profile + Change Password */}
      {userIsAdmin && (
        <>
          {/* Area de Permissões por Usuário */}
          <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                  <Sliders className="h-4 w-4 text-blue-700" />
                  Permissões por Usuário ({profiles.length})
                </h3>
                <p className="mt-0.5 text-xs text-slate-500">
                  Escolha exatamente quais telas e ações cada Vendedor pode acessar. Perfis Administrador sempre têm acesso total.
                </p>
              </div>
            </div>

            <ul className="divide-y divide-slate-200">
              {profiles.map((p) => {
                const isSelf = p.id === currentUser.id;
                const pIsAdmin = isAdminRole(p.role);
                const isEditing = editingPermsUserId === p.id;
                const allowedScreens = telaDefs
                  .filter((d) => p.permissions[d.key])
                  .map((d) => d.label);

                return (
                  <li key={p.id} className="py-3.5 first:pt-1 last:pb-1">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-bold text-slate-900">{p.name}</span>
                          <span className="font-mono text-xs text-slate-500">@{p.username}</span>
                          <span
                            className={`rounded px-2 py-0.5 text-[11px] font-semibold ${
                              pIsAdmin
                                ? 'bg-blue-50 text-blue-800'
                                : 'bg-slate-100 text-slate-700'
                            }`}
                          >
                            {p.role}
                          </span>
                        </div>
                        <p className="text-xs text-slate-600">
                          {pIsAdmin ? (
                            <span className="inline-flex items-center gap-1 font-medium text-blue-800">
                              <ShieldCheck className="h-3.5 w-3.5" />
                              Acesso irrestrito (todas as telas e ações administrativas)
                            </span>
                          ) : (
                            <>
                              <strong>Telas liberadas:</strong>{' '}
                              {allowedScreens.length > 0
                                ? allowedScreens.join(' · ')
                                : 'Apenas Meu Perfil'}
                            </>
                          )}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {isSelf ? (
                          <span className="text-xs font-semibold text-emerald-700">Sessão atual</span>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() =>
                                isEditing ? setEditingPermsUserId(null) : openPermissionsEditor(p)
                              }
                              aria-label={`Configurar permissões de ${p.name}`}
                              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                            >
                              <Sliders className="h-3.5 w-3.5" />
                              {isEditing ? 'Fechar Permissões' : 'Permissões'}
                            </button>

                            {confirmDeleteId === p.id ? (
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleDeleteProfile(p.id)}
                                  className="rounded bg-red-700 px-2.5 py-1.5 text-xs font-semibold text-white"
                                >
                                  Confirmar
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="rounded border border-slate-300 px-2 py-1.5 text-xs text-slate-600"
                                >
                                  Cancelar
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(p.id)}
                                aria-label={`Remover perfil ${p.name}`}
                                className="inline-flex items-center gap-1 rounded-md border border-red-200 px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                Remover
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </div>

                    {/* Expanded Per-User Permission Editor */}
                    {isEditing && (
                      <div className="mt-3 space-y-4 rounded-xl border border-blue-200 bg-slate-50 p-4">
                        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
                          <div className="flex items-center gap-2">
                            <label
                              htmlFor={`role-select-${p.id}`}
                              className="text-xs font-semibold text-slate-700"
                            >
                              Nível de acesso:
                            </label>
                            <select
                              id={`role-select-${p.id}`}
                              value={draftRole}
                              onChange={(e) => {
                                const next = e.target.value as 'Administrador' | 'Vendedor';
                                setDraftRole(next);
                                setDraftPermissions(getDefaultPermissionsForRole(next));
                              }}
                              className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-900"
                            >
                              <option value="Vendedor">Vendedor (Permissões customizadas)</option>
                              <option value="Administrador">Administrador (Acesso total)</option>
                            </select>
                          </div>

                          {draftRole === 'Vendedor' && (
                            <div className="flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setDraftPermissions({ ...DEFAULT_SELLER_PERMISSIONS })}
                                className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                              >
                                Padrão Vendedor
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setDraftPermissions({
                                    prospeccao: false,
                                    contatos: false,
                                    funil: true,
                                    followups: true,
                                    argumentos: false,
                                    listas: false,
                                    relatorios: false,
                                    novaColeta: false,
                                    excluirListas: false,
                                    exportarBackup: false,
                                    pesquisarArgumentosIa: false,
                                    gerenciarEquipe: false,
                                  })
                                }
                                className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                              >
                                Só Funil e Follow-ups
                              </button>
                            </div>
                          )}
                        </div>

                        {draftRole === 'Administrador' ? (
                          <p className="text-xs text-blue-900">
                            Como <strong>Administrador</strong>, este usuário terá acesso total a todas as telas, exportações, coletas e gestão de equipe.
                          </p>
                        ) : (
                          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                            <div>
                              <p className="mb-2 text-xs font-bold text-slate-800">
                                Telas que {p.name} pode visualizar
                              </p>
                              <div className="space-y-2">
                                {telaDefs.map((def) => (
                                  <label
                                    key={def.key}
                                    className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
                                  >
                                    <input
                                      type="checkbox"
                                      checked={Boolean(draftPermissions[def.key])}
                                      onChange={(e) =>
                                        setDraftPermissions((prev) => ({
                                          ...prev,
                                          [def.key]: e.target.checked,
                                        }))
                                      }
                                      className="mt-0.5 h-3.5 w-3.5 rounded border-slate-300 text-blue-700"
                                    />
                                    <span>
                                      <strong className="block text-slate-900">{def.label}</strong>
                                      <span className="text-[11px] text-slate-500">{def.description}</span>
                                    </span>
                                  </label>
                                ))}
                              </div>
                            </div>

                            <div>
                              <p className="mb-2 text-xs font-bold text-slate-800">
                                Ações operacionais permitidas
                              </p>
                              <div className="space-y-2">
                                {acaoDefs.map((def) => (
                                  <label
                                    key={def.key}
                                    className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
                                  >
                                    <input
                                      type="checkbox"
                                      checked={Boolean(draftPermissions[def.key])}
                                      onChange={(e) =>
                                        setDraftPermissions((prev) => ({
                                          ...prev,
                                          [def.key]: e.target.checked,
                                        }))
                                      }
                                      className="mt-0.5 h-3.5 w-3.5 rounded border-slate-300 text-blue-700"
                                    />
                                    <span>
                                      <strong className="block text-slate-900">{def.label}</strong>
                                      <span className="text-[11px] text-slate-500">{def.description}</span>
                                    </span>
                                  </label>
                                ))}
                              </div>
                            </div>
                          </div>
                        )}

                        <div className="flex items-center justify-end gap-2 border-t border-slate-200 pt-3">
                          <button
                            type="button"
                            onClick={() => setEditingPermsUserId(null)}
                            className="rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700"
                          >
                            Cancelar
                          </button>
                          <button
                            type="button"
                            disabled={savingPerms}
                            onClick={() => handleSavePermissions(p.id)}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-1.5 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
                          >
                            <Save className="h-3.5 w-3.5" />
                            {savingPerms ? 'Salvando...' : 'Salvar Permissões'}
                          </button>
                        </div>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            {/* Create New Team Profile with Initial Permissions */}
            <section className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-7">
              <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <UserPlus className="h-4 w-4 text-slate-500" />
                Criar Novo Perfil na Equipe
              </h3>
              <form onSubmit={handleCreateTeamUser} className="mt-4 space-y-3">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="team-name" className="block text-xs font-semibold text-slate-700">
                      Nome completo *
                    </label>
                    <input
                      id="team-name"
                      type="text"
                      value={regName}
                      onChange={(e) => setRegName(e.target.value)}
                      placeholder="Ex.: Carlos Vendas"
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                      required
                    />
                  </div>
                  <div>
                    <label htmlFor="team-username" className="block text-xs font-semibold text-slate-700">
                      Usuário de login *
                    </label>
                    <input
                      id="team-username"
                      type="text"
                      value={regUsername}
                      onChange={(e) => setRegUsername(e.target.value)}
                      placeholder="ex.: carlos.vendas"
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                      required
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="team-role" className="block text-xs font-semibold text-slate-700">
                    Perfil / Função
                  </label>
                  <select
                    id="team-role"
                    value={regRole}
                    onChange={(e) =>
                      handleRegRoleChange(e.target.value as 'Administrador' | 'Vendedor')
                    }
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  >
                    <option value="Vendedor">Vendedor (escolher permissões abaixo)</option>
                    <option value="Administrador">Administrador (acesso total)</option>
                  </select>
                </div>

                {regRole === 'Vendedor' && (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                    <p className="text-xs font-semibold text-slate-800">
                      Permissões iniciais deste vendedor:
                    </p>
                    <div className="mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                      {PERMISSION_DEFINITIONS.filter((d) => d.key !== 'gerenciarEquipe').map(
                        (def) => (
                          <label
                            key={def.key}
                            className="flex cursor-pointer items-center gap-2 text-xs text-slate-700"
                          >
                            <input
                              type="checkbox"
                              checked={Boolean(regPermissions[def.key])}
                              onChange={(e) =>
                                setRegPermissions((prev) => ({
                                  ...prev,
                                  [def.key]: e.target.checked,
                                }))
                              }
                              className="h-3.5 w-3.5 rounded border-slate-300 text-blue-700"
                            />
                            <span>{def.label}</span>
                          </label>
                        ),
                      )}
                    </div>
                  </div>
                )}

                <div>
                  <label htmlFor="team-password" className="block text-xs font-semibold text-slate-700">
                    Senha inicial segura *
                  </label>
                  <input
                    id="team-password"
                    type="password"
                    value={regPassword}
                    onChange={(e) => setRegPassword(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                    required
                  />
                  {renderPasswordRules(regPwdCheck)}
                </div>

                <button
                  type="submit"
                  disabled={isLoading || !regPwdCheck.valid}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
                >
                  <Users className="h-3.5 w-3.5" />
                  Cadastrar Perfil na Equipe
                </button>
              </form>
            </section>

            {/* Change Password */}
            <section className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-5">
              <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <KeyRound className="h-4 w-4 text-slate-500" />
                Alterar Minha Senha
              </h3>
              <form onSubmit={handleChangePassword} className="mt-4 space-y-3">
                <div>
                  <label htmlFor="pwd-current" className="block text-xs font-semibold text-slate-700">
                    Senha atual
                  </label>
                  <input
                    id="pwd-current"
                    type="password"
                    autoComplete="current-password"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                    required
                  />
                </div>
                <div>
                  <label htmlFor="pwd-new" className="block text-xs font-semibold text-slate-700">
                    Nova senha segura
                  </label>
                  <input
                    id="pwd-new"
                    type="password"
                    autoComplete="new-password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                    required
                  />
                  {renderPasswordRules(newPwdCheck)}
                </div>
                <button
                  type="submit"
                  disabled={isLoading || !newPwdCheck.valid}
                  className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  Atualizar Senha
                </button>
              </form>
            </section>
          </div>

          {/* Contas de Clientes Separadas (Multi-Tenant / SaaS — somente Admin Principal) */}
          {isPlatformOwner && (
            <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3">
                <div>
                  <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                    <Building2 className="h-4 w-4 text-blue-700" />
                    Contas de Clientes Separadas (Multi-Tenant / SaaS)
                  </h3>
                  <p className="mt-1 text-xs text-slate-500">
                    Crie ambientes 100% isolados para vender o LeadRadar a outros clientes. Cada conta tem seus próprios leads, listas, funil CRM, argumentos e vendedores, sem acesso aos dados de outras contas.
                  </p>
                </div>
                <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-700">
                  {workspaces.length} conta(s) ativa(s)
                </span>
              </div>

              {/* Lista de contas existentes */}
              {workspaces.length > 0 && (
                <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                  {workspaces.map((ws) => (
                    <div
                      key={ws.id}
                      className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
                    >
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-slate-900">{ws.name}</span>
                          {ws.isPlatformDefault ? (
                            <span className="rounded bg-blue-50 px-1.5 py-0.5 text-[10px] font-semibold text-blue-700">
                              Conta Principal
                            </span>
                          ) : (
                            <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">
                              Cliente Isolado
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-slate-500">
                          Admin: {ws.adminUsername ? `@${ws.adminUsername}` : '—'} ·{' '}
                          {ws.userCount ?? 0} usuário(s) · ID: <code className="font-mono">{ws.id}</code>
                        </p>
                      </div>

                      {!ws.isPlatformDefault && (
                        <div>
                          {confirmDeleteWsId === ws.id ? (
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => handleDeleteWorkspace(ws.id)}
                                className="rounded-md bg-red-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-red-700"
                              >
                                Confirmar exclusão
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteWsId(null)}
                                className="rounded-md border border-slate-300 px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50"
                              >
                                Cancelar
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteWsId(ws.id)}
                              className="inline-flex items-center gap-1 rounded-md border border-red-200 px-2.5 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-50"
                            >
                              <Trash2 className="h-3 w-3" />
                              Remover Conta
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {/* Formulário para criar nova conta isolada */}
              <form
                onSubmit={handleCreateClientWorkspace}
                className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4"
              >
                <p className="text-xs font-bold text-slate-900">
                  Criar Nova Conta Isolada para Cliente
                </p>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  <div>
                    <label htmlFor="client-ws-name" className="block text-xs font-semibold text-slate-700">
                      Nome da empresa / conta do cliente *
                    </label>
                    <input
                      id="client-ws-name"
                      type="text"
                      value={clientWsName}
                      onChange={(e) => setClientWsName(e.target.value)}
                      placeholder="Ex.: Agência Impulso Digital"
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                      required
                    />
                  </div>
                  <div>
                    <label htmlFor="client-admin-name" className="block text-xs font-semibold text-slate-700">
                      Nome do responsável (Admin da conta) *
                    </label>
                    <input
                      id="client-admin-name"
                      type="text"
                      value={clientAdminName}
                      onChange={(e) => setClientAdminName(e.target.value)}
                      placeholder="Ex.: João Silva"
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                      required
                    />
                  </div>
                  <div>
                    <label htmlFor="client-username" className="block text-xs font-semibold text-slate-700">
                      Usuário de login do cliente *
                    </label>
                    <input
                      id="client-username"
                      type="text"
                      value={clientUsername}
                      onChange={(e) => setClientUsername(e.target.value)}
                      placeholder="ex.: joao.impulso"
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                      required
                    />
                  </div>
                  <div>
                    <label htmlFor="client-password" className="block text-xs font-semibold text-slate-700">
                      Senha inicial segura *
                    </label>
                    <input
                      id="client-password"
                      type="password"
                      autoComplete="new-password"
                      value={clientPassword}
                      onChange={(e) => setClientPassword(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                      required
                    />
                  </div>
                </div>

                {renderPasswordRules(clientPwdCheck)}

                <label className="flex items-center gap-2 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={clientIncludeSamples}
                    onChange={(e) => setClientIncludeSamples(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-slate-300 text-blue-700"
                  />
                  <span>Incluir listas e leads de exemplo nesta nova conta (desmarque para começar zerada)</span>
                </label>

                <button
                  type="submit"
                  disabled={creatingClient || !clientPwdCheck.valid}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {creatingClient ? 'Criando conta...' : 'Criar Conta de Cliente Isolada'}
                </button>
              </form>
            </section>
          )}
        </>
      )}
    </div>
  );
};
