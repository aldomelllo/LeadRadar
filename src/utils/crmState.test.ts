import test from 'node:test';
import assert from 'node:assert/strict';
import { INITIAL_LEADS, INITIAL_LISTS } from '../data/presetLists.ts';
import {
  applyLeadStageChange,
  createInitialPersistedState,
  deleteListFromState,
  isLeadInCrmFunnel,
  mergeBackupIntoState,
  mergeProspectedResults,
  normalizePersistedState,
  reconcileCrmState,
  registerLeadContact,
  updateLeadDetails,
} from './crmState.ts';
import { evaluateGmnFreshness, evaluateOperatingStatus, sanitizeHttpUrl } from './leadAudit.ts';
import { validateStrongPassword, validateUsername } from './authUtils.ts';

test('reconcileCrmState keeps local progress when server cold-starts with seed data', () => {
  const seedServer = createInitialPersistedState(INITIAL_LISTS, INITIAL_LEADS, 0);
  const localMutated = createInitialPersistedState(
    INITIAL_LISTS.slice(0, 1),
    INITIAL_LEADS.slice(0, 2),
    1_700_000_000_000,
  );

  const result = reconcileCrmState(localMutated, seedServer, seedServer);
  assert.equal(result.state.updatedAt, 1_700_000_000_000);
  assert.equal(result.state.lists.length, 1);
  assert.equal(result.shouldSyncToServer, true);
  assert.equal(result.shouldSyncToLocal, false);
});

test('reconcileCrmState adopts newer server state and writes it to localStorage', () => {
  const localOlder = createInitialPersistedState(INITIAL_LISTS, INITIAL_LEADS, 1_700_000_000_000);
  const serverNewer = createInitialPersistedState(
    INITIAL_LISTS.slice(0, 1),
    INITIAL_LEADS.slice(0, 1),
    1_700_000_500_000,
  );

  const result = reconcileCrmState(localOlder, serverNewer, localOlder);
  assert.equal(result.state.updatedAt, 1_700_000_500_000);
  assert.equal(result.state.leads.length, 1);
  assert.equal(result.shouldSyncToLocal, true);
  assert.equal(result.shouldSyncToServer, false);
});

test('registerLeadContact immediately moves a novo lead into CRM funnel with contact history', () => {
  const novoLead = INITIAL_LEADS.find((l) => l.stage === 'novo' && l.contactCount === 0);
  assert.ok(novoLead, 'Expected an uncontacted novo lead in seed data');
  assert.equal(isLeadInCrmFunnel(novoLead), false);

  const contacted = registerLeadContact(novoLead, {
    channel: 'whatsapp',
    messagePreview: 'Olá, vi sua ficha no Google Meu Negócio.',
    nowIso: '2026-11-20T12:00:00.000Z',
  });

  assert.equal(contacted.stage, 'mensagem_enviada');
  assert.equal(contacted.contactCount, 1);
  assert.equal(contacted.lastContactedAt, '2026-11-20T12:00:00.000Z');
  assert.equal(contacted.contactHistory.length, 1);
  assert.equal(isLeadInCrmFunnel(contacted), true);
});

test('applyLeadStageChange records mandatory loss OBS and reason when marking lead as perdido', () => {
  const lead = INITIAL_LEADS[0];
  const lost = applyLeadStageChange(lead, 'perdido', '2026-11-21T10:00:00.000Z', {
    lossReason: 'Já possui agência / fornecedor',
    mandatoryObs: 'Cliente fechou contrato anual com outra agência mês passado.',
    author: 'Aldo Melo',
  });

  assert.equal(lost.stage, 'perdido');
  assert.equal(lost.lossReason, 'Já possui agência / fornecedor');
  assert.equal(lost.mandatoryObs, 'Cliente fechou contrato anual com outra agência mês passado.');
  assert.equal(lost.contactHistory[0].messagePreview.includes('Perdido'), true);
});

test('updateLeadDetails updates phone, website, address and recalculates digital diagnosis', () => {
  const lead = INITIAL_LEADS[0]; // initially sem_site
  const updated = updateLeadDetails(lead, {
    phone: '(11) 91234-5678',
    website: 'clinicaodontovida.com.br',
    address: 'Rua Augusta, 500 - São Paulo',
    contactPerson: 'Dra. Ana Paula',
    email: 'contato@clinicaodontovida.com.br',
    serviceModel: 'fisico',
  });

  assert.equal(updated.whatsappNormalized, '5511912345678');
  assert.equal(updated.website, 'https://clinicaodontovida.com.br/');
  assert.equal(updated.websiteStatus, 'proprio');
  assert.equal(updated.contactPerson, 'Dra. Ana Paula');
  assert.equal(updated.recommendedServices.includes('Site Institucional'), false);
});

test('sanitizeHttpUrl rejects javascript: and data: schemes while normalizing valid domains', () => {
  assert.equal(sanitizeHttpUrl('javascript:alert(1)'), null);
  assert.equal(sanitizeHttpUrl('data:text/html,<h1>x</h1>'), null);
  assert.equal(sanitizeHttpUrl('sebrae.com.br/artigo'), 'https://sebrae.com.br/artigo');
});

test('evaluateGmnFreshness never falsely marks active profiles with photos and strong reviews as empty', () => {
  // Simulates a business with 10 photos, opening hours, 65 reviews, where Places API returned a 9-month-old "relevant" review
  const now = Date.parse('2026-11-21T15:00:00.000Z');
  const oldRelevantReview = { publishTime: '2026-02-10T10:00:00.000Z' };
  const result = evaluateGmnFreshness([oldRelevantReview], 10, true, 65, now);

  assert.equal(result.gmnFreshness, 'atualizada');
  assert.equal(result.gmnLastUpdateLabel.includes('10+ fotos'), true);
  assert.equal(result.gmnLastUpdateLabel.includes('Sem fotos'), false);
});

test('evaluateOperatingStatus detects open, closing soon, closed, and temporarily closed accurately', () => {
  const baseLead = {
    businessStatus: 'OPERATIONAL' as const,
    hasHours: true,
    utcOffsetMinutes: -180, // BRT UTC-3
    openingHours: {
      periods: [{ open: { day: 6, hour: 9, minute: 0 }, close: { day: 6, hour: 18, minute: 0 } }],
    },
  };

  // Saturday 14:00 BRT = 17:00 UTC
  const openStatus = evaluateOperatingStatus(baseLead, Date.parse('2026-11-21T17:00:00.000Z'));
  assert.equal(openStatus.state, 'aberto');

  // Saturday 17:30 BRT = 20:30 UTC (30 min before close)
  const closingSoon = evaluateOperatingStatus(baseLead, Date.parse('2026-11-21T20:30:00.000Z'));
  assert.equal(closingSoon.state, 'fechando_em_breve');
  assert.equal(closingSoon.label.includes('30 min'), true);

  // Saturday 19:00 BRT = 22:00 UTC (closed)
  const closed = evaluateOperatingStatus(baseLead, Date.parse('2026-11-21T22:00:00.000Z'));
  assert.equal(closed.state, 'fechado');

  // Temporarily closed overrides periods
  const tempClosed = evaluateOperatingStatus(
    { ...baseLead, businessStatus: 'CLOSED_TEMPORARILY' },
    Date.parse('2026-11-21T17:00:00.000Z'),
  );
  assert.equal(tempClosed.state, 'fechado_temporariamente');
});

test('deleteListFromState preserves contacted CRM leads and argumentsDb', () => {
  const initial = createInitialPersistedState(INITIAL_LISTS, INITIAL_LEADS, 100);
  const { nextState, removedLeadsCount, preservedCrmLeadsCount } = deleteListFromState(
    initial,
    INITIAL_LISTS[0].id,
    { removeContactedLeads: false, nowMs: 200 },
  );

  assert.equal(nextState.lists.some((l) => l.id === INITIAL_LISTS[0].id), false);
  assert.equal(removedLeadsCount, 1);
  assert.equal(preservedCrmLeadsCount, 2);
  assert.equal(nextState.argumentsDb.length, initial.argumentsDb.length);
});

test('normalizePersistedState preserves v1 localStorage leads without data loss and seeds argumentsDb', () => {
  const v1Payload = {
    lists: INITIAL_LISTS,
    leads: INITIAL_LEADS,
    updatedAt: 1_700_000_123_000,
    version: 1,
  };
  const migrated = normalizePersistedState(v1Payload, INITIAL_LISTS, INITIAL_LEADS);
  assert.equal(migrated.leads.length, INITIAL_LEADS.length);
  assert.equal(migrated.updatedAt, 1_700_000_123_000);
  assert.ok(migrated.argumentsDb.length >= 3);
});

test('mergeBackupIntoState safely merges imported JSON backups without overwriting existing leads', () => {
  const current = createInitialPersistedState(INITIAL_LISTS, INITIAL_LEADS, 100);
  const backupJson = JSON.stringify({
    lists: [
      {
        id: 'lista-imported',
        name: 'Estética · Campinas',
        niche: 'Estética',
        city: 'Campinas, SP',
        description: 'Backup',
        createdAt: '2026-11-20T00:00:00.000Z',
        source: 'google_places',
      },
    ],
    leads: [{ ...INITIAL_LEADS[0], id: 'lead-imported-1', listId: 'lista-imported' }],
    argumentsDb: [],
  });

  const merged = mergeBackupIntoState(current, backupJson, 'merge', 999);
  assert.equal(merged.ok, true);
  if (merged.ok) {
    assert.equal(merged.importedLeads, 1);
    assert.equal(merged.nextState.leads.length, INITIAL_LEADS.length + 1);
  }
});

test('validateStrongPassword and validateUsername enforce secure profile credentials', () => {
  assert.equal(validateStrongPassword('123456').valid, false);
  assert.equal(validateStrongPassword('Senha123').valid, false); // missing symbol
  assert.equal(validateStrongPassword('Senha@2026').valid, true);
  assert.equal(validateUsername('al').valid, false);
  assert.equal(validateUsername('aldo.melo').valid, true);
});

test('mergeProspectedResults appends new list and deduplicates leads', () => {
  const initial = createInitialPersistedState(INITIAL_LISTS, INITIAL_LEADS, 100);
  const dupLead = INITIAL_LEADS[0];
  const freshLead = { ...INITIAL_LEADS[0], id: 'place-brand-new', listId: 'lista-new' };
  const newList = {
    id: 'lista-new',
    name: 'Restaurantes · Campinas',
    niche: 'Restaurantes',
    city: 'Campinas, SP',
    description: 'Nova coleta',
    createdAt: '2026-11-20T14:00:00.000Z',
    source: 'google_places' as const,
  };

  const merged = mergeProspectedResults(initial, newList, [dupLead, freshLead], 500);
  assert.equal(merged.addedCount, 1);
  assert.equal(merged.skippedDuplicates, 1);
  assert.equal(merged.nextState.lists[0].id, 'lista-new');
});
