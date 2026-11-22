import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ADMIN_PERMISSIONS,
  canAccessSection,
  getDefaultPermissionsForRole,
  getFirstAllowedSection,
  isAdminRole,
  normalizePermissions,
} from './authUtils';
import type { UserProfilePublic } from '../types/lead';

test('getDefaultPermissionsForRole grants full access to Administrador and restricted access to Vendedor', () => {
  const adminPerms = getDefaultPermissionsForRole('Administrador');
  assert.deepEqual(adminPerms, ADMIN_PERMISSIONS);
  assert.equal(adminPerms.relatorios, true);
  assert.equal(adminPerms.gerenciarEquipe, true);

  const sellerPerms = getDefaultPermissionsForRole('Vendedor');
  assert.equal(sellerPerms.prospeccao, true);
  assert.equal(sellerPerms.funil, true);
  assert.equal(sellerPerms.relatorios, false);
  assert.equal(sellerPerms.excluirListas, false);
  assert.equal(sellerPerms.exportarBackup, false);
  assert.equal(sellerPerms.gerenciarEquipe, false);
});

test('normalizePermissions prevents non-admin privilege escalation and preserves admin full access', () => {
  const escalatedAttempt = normalizePermissions(
    { gerenciarEquipe: true, relatorios: true, prospeccao: false },
    'Vendedor',
  );
  assert.equal(escalatedAttempt.gerenciarEquipe, false);
  assert.equal(escalatedAttempt.relatorios, true);
  assert.equal(escalatedAttempt.prospeccao, false);

  const adminNormalized = normalizePermissions({ prospeccao: false, relatorios: false }, 'Administrador');
  assert.equal(adminNormalized.prospeccao, true);
  assert.equal(adminNormalized.relatorios, true);
  assert.equal(adminNormalized.gerenciarEquipe, true);
});

test('canAccessSection and getFirstAllowedSection restrict views based on user permissions', () => {
  assert.equal(canAccessSection(null, 'prospeccao'), false);
  assert.equal(isAdminRole('Administrador'), true);
  assert.equal(isAdminRole('Vendedor'), false);

  const restrictedSeller: UserProfilePublic = {
    id: 'usr-2',
    name: 'Carlos Vendas',
    username: 'carlos.vendas',
    role: 'Vendedor',
    permissions: normalizePermissions(
      {
        prospeccao: false,
        contatos: false,
        funil: true,
        followups: true,
        argumentos: false,
        listas: false,
        relatorios: false,
      },
      'Vendedor',
    ),
    createdAt: '2026-11-21T10:00:00.000Z',
  };

  assert.equal(canAccessSection(restrictedSeller, 'prospeccao'), false);
  assert.equal(canAccessSection(restrictedSeller, 'relatorios'), false);
  assert.equal(canAccessSection(restrictedSeller, 'funil'), true);
  assert.equal(canAccessSection(restrictedSeller, 'followups'), true);
  assert.equal(canAccessSection(restrictedSeller, 'perfil'), true);
  assert.equal(getFirstAllowedSection(restrictedSeller), 'funil');
});
