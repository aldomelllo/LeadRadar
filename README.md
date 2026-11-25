# LeadRadar GMN

Plataforma de prospecção no Google Meu Negócio com auditoria automática de site, redes sociais e atualização da ficha GMN, funil CRM anti-duplicidade, WhatsApp Web, follow-ups, base de argumentos (FAQ) com IA e gestão de equipe/permissões.

## Arquitetura para Vercel (Plano Gratuito Hobby)

- **Frontend (Static CDN):** Vite + React 19 + Tailwind CSS v4 compilados em `dist/`.
- **Backend (1 única Vercel Function):** [`api/index.ts`](api/index.ts) expõe a aplicação Express ([`server/app.ts`](server/app.ts)), utilizando apenas **1 de 12** funções permitidas no plano Hobby e `maxDuration: 60s` para chamadas ao Google Places e Gemini.
- **Armazenamento adaptativo ([`server/storage.ts`](server/storage.ts)):**
  - **Vercel + Upstash Redis / Vercel KV (Recomendado — gratuito):** ativado automaticamente quando `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN` (ou `KV_REST_API_URL` + `KV_REST_API_TOKEN`) estão configurados. Mantém usuários e dados do CRM persistidos entre dispositivos e cold starts.
  - **Vercel sem banco externo (Fallback automático):** utiliza `/tmp` (compatível com o sistema de arquivos somente leitura da Vercel), sessões assinadas resilientes a cold starts e reconciliação automática do CRM com o `localStorage` do navegador.
  - **Desenvolvimento local:** salva em `.data/` no disco.

## Como publicar na Vercel (Plano Hobby)

1. Acesse [vercel.com/new](https://vercel.com/new) e importe o repositório `aldomelllo/LeadRadar`.
2. A Vercel detectará automaticamente o `vercel.json` (Framework: **Vite**, Build: `npm run build`, Output: `dist`).
3. Em **Settings → Environment Variables**, adicione:
   - `AUTH_SESSION_SECRET` *(recomendado)* — string longa e aleatória (ex.: `openssl rand -hex 32`)
   - `GOOGLE_MAPS_API_KEY` — chave da Google Maps / Places API (New)
   - `VITE_GOOGLE_MAPS_API_KEY` — mesma chave (ou chave restrita por domínio) para o mapa no navegador
   - `GEMINI_API_KEY` — chave da Gemini API (para auditoria de redes, pesquisa de argumentos e sugestão de mensagens)
4. *(Opcional, gratuito e recomendado para uso em equipe)* No painel do projeto na Vercel, vá em **Storage → Browse Marketplace → Upstash Redis** (plano gratuito) e conecte ao projeto. As variáveis REST serão injetadas automaticamente.
5. *(Opcional, caso não conecte Redis)* Defina `ADMIN_USERNAME`, `ADMIN_PASSWORD` e `ADMIN_NAME` nas variáveis de ambiente para manter o login do Administrador sempre disponível mesmo após cold starts.
6. Clique em **Deploy** e valide o endpoint `/api/health` após a publicação.

## Desenvolvimento Local

```bash
npm install
cp .env.example .env
npm run dev
```

## Scripts Disponíveis

| Comando | Descrição |
| --- | --- |
| `npm run dev` | Inicia servidor Express + Vite HMR em `http://localhost:3000` |
| `npm run build` | Gera o build de produção do frontend em `dist/` |
| `npm start` | Executa o servidor Express servindo o build `dist/` |
| `npm run lint` | Verifica tipagem TypeScript (`tsc --noEmit`) |
| `npm test` | Executa testes unitários e de integração da API e armazenamento |
