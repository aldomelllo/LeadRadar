import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzePlaceForLead,
  buildSuggestedWhatsAppMessage,
  buildWhatsAppWebUrl,
  checkDuplicateContactGuard,
  classifyWebsite,
  evaluateGmnFreshness,
  leadsToCsv,
  normalizeBrazilianPhoneToWhatsApp,
  recommendServices,
} from './leadAudit';

test('normalizeBrazilianPhoneToWhatsApp handles formatted local and international numbers', () => {
  assert.equal(normalizeBrazilianPhoneToWhatsApp('(11) 99876-5432'), '5511998765432');
  assert.equal(normalizeBrazilianPhoneToWhatsApp('+55 41 3344-5566'), '554133445566');
  assert.equal(normalizeBrazilianPhoneToWhatsApp(''), '');
});

test('classifyWebsite distinguishes own site, social link, and missing website', () => {
  const noSite = classifyWebsite(null);
  assert.equal(noSite.websiteStatus, 'sem_site');

  const instaOnly = classifyWebsite('https://www.instagram.com/clinicaexemplo');
  assert.equal(instaOnly.websiteStatus, 'apenas_rede_social');
  assert.equal(instaOnly.extractedSocial.instagram, 'https://www.instagram.com/clinicaexemplo');

  const ownSite = classifyWebsite('https://clinicaexemplo.com.br');
  assert.equal(ownSite.websiteStatus, 'proprio');
});

test('evaluateGmnFreshness detects updated, moderate, and outdated profiles', () => {
  const now = Date.UTC(2026, 10, 16);
  const recent = evaluateGmnFreshness(
    [{ publishTime: new Date(now - 5 * 86_400_000).toISOString() }],
    8,
    true,
    45,
    now,
  );
  assert.equal(recent.gmnFreshness, 'atualizada');
  assert.equal(recent.gmnLastReviewDays, 5);

  const outdated = evaluateGmnFreshness(
    [{ publishTime: new Date(now - 240 * 86_400_000).toISOString() }],
    0,
    false,
    2,
    now,
  );
  assert.equal(outdated.gmnFreshness, 'desatualizada');
});

test('recommendServices targets missing website, outdated GMN, and missing social', () => {
  const services = recommendServices({
    websiteStatus: 'sem_site',
    socialStatus: 'ausente',
    gmnFreshness: 'desatualizada',
    rating: 4.0,
    reviewCount: 12,
  });
  assert.deepEqual(services, ['Site Institucional', 'Gestão de GMN', 'Redes Sociais']);
});

test('buildWhatsAppWebUrl and checkDuplicateContactGuard enforce safe outreach', () => {
  const msg = buildSuggestedWhatsAppMessage({
    name: 'Odonto Prime',
    niche: 'Clínicas Odontológicas',
    city: 'Curitiba, PR',
    websiteStatus: 'sem_site',
    socialStatus: 'ausente',
    gmnFreshness: 'desatualizada',
    reviewCount: 14,
    rating: 4.1,
    recommendedServices: ['Site Institucional', 'Gestão de GMN'],
  });
  assert.ok(msg.includes('Odonto Prime'));
  assert.ok(msg.includes('sem site institucional'));

  const url = buildWhatsAppWebUrl('(41) 99123-4567', msg);
  assert.ok(url.startsWith('https://wa.me/5541991234567?text='));

  const cleanGuard = checkDuplicateContactGuard({
    stage: 'novo',
    contactCount: 0,
    lastContactedAt: null,
  });
  assert.equal(cleanGuard.alreadyContacted, false);

  const blockedGuard = checkDuplicateContactGuard({
    stage: 'mensagem_enviada',
    contactCount: 1,
    lastContactedAt: '2026-11-16T10:00:00.000Z',
  });
  assert.equal(blockedGuard.alreadyContacted, true);
  assert.ok(blockedGuard.warningMessage);
});

test('analyzePlaceForLead maps Google Place payload and exports CSV cleanly', () => {
  const lead = analyzePlaceForLead(
    {
      id: 'place_123',
      displayName: { text: 'Studio Forma Fitness' },
      formattedAddress: 'Av. Paulista, 1000 - São Paulo, SP',
      nationalPhoneNumber: '(11) 98888-7777',
      websiteUri: undefined,
      rating: 4.6,
      userRatingCount: 18,
      location: { latitude: -23.561, longitude: -46.656 },
    },
    { niche: 'Academias', city: 'São Paulo, SP', listId: 'list_1' },
  );

  assert.equal(lead.websiteStatus, 'sem_site');
  assert.equal(lead.whatsappNormalized, '5511988887777');
  assert.ok(lead.recommendedServices.includes('Site Institucional'));

  const csv = leadsToCsv([lead]);
  assert.ok(csv.includes('"Studio Forma Fitness"'));
  assert.ok(csv.includes('"5511988887777"') === false); // CSV exports formatted phone
  assert.ok(csv.includes('"(11) 98888-7777"'));
});
