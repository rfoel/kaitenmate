// OAuth 2.1 do MCP dos agentes (spec de autorização do MCP): claude.ai, Claude Code, Cursor etc. conectam só com a
// URL https://api.kaitenmate.com/mcp. Sem credencial o /mcp responde 401 e o cliente descobre o resto sozinho:
//   GET  /.well-known/oauth-protected-resource[/mcp]  (RFC 9728) → quem autoriza é esta mesma API
//   GET  /.well-known/oauth-authorization-server       (RFC 8414) → endpoints abaixo
//   POST /oauth/register   registro dinâmico de cliente (RFC 7591)
//   GET  /oauth/authorize  página de login (email + código, igual ao site) e de consentimento; PKCE S256 obrigatório
//   POST /oauth/token      authorization_code e refresh_token (o refresh gira a cada uso)
//   POST /oauth/revoke     (RFC 7009)
//
// Cada app conectado ganha uma chave de agente própria na conta (aparece em conta → Agentes de IA, com rótulo do app,
// e revogar lá corta o acesso na hora). Conectar o mesmo app de novo reaproveita a chave, para não perder partidas.
// Os tokens apontam para essa chave: access "kmo_..." (1 h) e refresh "kmr_..." (90 dias). No servidor fica só o hash.
//
// Itens na tabela (ver também server/app.ts):
//   cliente   OCLIENT#<id>        OCLIENT   name, redirectUris, method, secretHash?, createdAt, expiresAt
//   pedido    OAREQ#<id>          OAREQ     clientId, redirectUri, state?, challenge, browser, lang, email?, userId?, expiresAt
//   código    OCODE#<hash>        OCODE     clientId, redirectUri, challenge, userId, keyId, keyHash, label, expiresAt
//   access    OTOKEN#<hash>       OTOKEN    clientId, userId, keyId, keyHash, label, expiresAt
//   refresh   OREFRESH#<hash>     OREFRESH  clientId, userId, keyId, keyHash, label, expiresAt
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Backend, Item } from './app';
import { createApp, KEYS, sha256, ttl } from './app';
import { validUsername } from '../src/net/rating';
import type { ErrorCode } from '../src/net/protocol';

type App = ReturnType<typeof createApp>;

export interface Req {
  method: string;
  path: string;
  headers: Record<string, string | undefined>;
  query: Record<string, string | undefined>;
  body: string | null;
}
export interface Res {
  status: number;
  headers: Record<string, string>;
  body: string;
}
/** A chave de agente por trás de um access token. */
export interface OAuthKey {
  id: string;
  userId: string;
  label: string;
}

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const REQ_TTL = 30 * MIN;
const CODE_TTL = 10 * MIN;
const ACCESS_TTL = 60 * MIN;
const REFRESH_TTL = 90 * DAY;
/** Cliente registrado e sem uso some depois disso (cada token emitido renova). */
const CLIENT_TTL = 180 * DAY;
const SCOPE = 'play';
const COOKIE = 'km_oauth';
const AUTH_METHODS = ['none', 'client_secret_post', 'client_secret_basic'];
const GRANTS = ['authorization_code', 'refresh_token'];

export const ACCESS_RE = /^kmo_[\w-]{43}$/;
const REFRESH_RE = /^kmr_[\w-]{43}$/;
const CODE_RE = /^kmc_[\w-]{43}$/;

const K = {
  client: (id: string) => ({ pk: `OCLIENT#${id}`, sk: 'OCLIENT' }),
  req: (id: string) => ({ pk: `OAREQ#${id}`, sk: 'OAREQ' }),
  code: (hash: string) => ({ pk: `OCODE#${hash}`, sk: 'OCODE' }),
  access: (hash: string) => ({ pk: `OTOKEN#${hash}`, sk: 'OTOKEN' }),
  refresh: (hash: string) => ({ pk: `OREFRESH#${hash}`, sk: 'OREFRESH' }),
};

const idOf = (client: Item) => (client.pk as string).slice('OCLIENT#'.length);
const secret = (prefix: string) => `${prefix}${randomBytes(32).toString('base64url')}`;
const newId = () => randomBytes(16).toString('base64url');
const str = (v: unknown, max = 500) => (typeof v === 'string' ? v.slice(0, max) : undefined);
const sameHash = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const isLoopback = (host: string) => host === 'localhost' || host === '127.0.0.1' || host === '[::1]';

/** https://api.kaitenmate.com em produção; http://localhost:8787 no servidor local. */
export function baseUrl(headers: Record<string, string | undefined>): string {
  const host = headers.host ?? headers.Host ?? 'api.kaitenmate.com';
  const local = isLoopback(host.replace(/:\d+$/, ''));
  const proto = headers['x-forwarded-proto'] ?? (local ? 'http' : 'https');
  return `${proto}://${host}`;
}

/** Cabeçalho do 401 do /mcp: aponta o cliente para os metadados (e daí para o login). */
export const challenge = (base: string, error?: string) =>
  `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/mcp", scope="${SCOPE}"` +
  (error ? `, error="${error}"` : '');

// ---------- endereço de volta ----------

const BAD_SCHEMES = new Set(['javascript:', 'data:', 'file:', 'vbscript:', 'blob:', 'about:', 'http:', 'https:']);

/** https, http só no próprio computador (localhost) ou esquema de app (cursor://, vscode://…). */
function validRedirect(u: unknown): string | null {
  if (typeof u !== 'string' || u.length > 500) return null;
  let url: URL;
  try {
    url = new URL(u);
  } catch {
    return null;
  }
  if (url.hash) return null;
  if (url.protocol === 'https:') return u;
  if (url.protocol === 'http:') return isLoopback(url.hostname) ? u : null;
  return !BAD_SCHEMES.has(url.protocol) && /^[a-z][a-z0-9+.-]*:$/.test(url.protocol) ? u : null;
}

/** Igual ao registrado; no localhost vale qualquer porta (RFC 8252, apps nativos). */
function redirectMatches(registered: string[], asked: string): boolean {
  if (registered.includes(asked)) return true;
  let a: URL;
  try {
    a = new URL(asked);
  } catch {
    return false;
  }
  if (a.protocol !== 'http:' || !isLoopback(a.hostname)) return false;
  return registered.some((r) => {
    const u = new URL(r);
    return u.protocol === 'http:' && u.hostname === a.hostname && u.pathname === a.pathname && u.search === a.search;
  });
}

/** Onde o usuário volta, para mostrar no consentimento: o host (claude.ai, localhost) ou o esquema do app. */
function shownTarget(redirectUri: string): string {
  const u = new URL(redirectUri);
  return u.protocol === 'http:' || u.protocol === 'https:' ? u.hostname : `${u.protocol}//${u.hostname}`;
}

/** resource (RFC 8707) tem que ser esta API (o /mcp ou a raiz). */
function validResource(r: string, base: string): boolean {
  try {
    const u = new URL(r);
    return u.origin === new URL(base).origin && ['', '/', '/mcp', '/mcp/'].includes(u.pathname);
  } catch {
    return false;
  }
}

// ---------- textos da página ----------

type Lang = 'en' | 'pt';
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const TEXTS = {
  en: {
    title: 'Connect to Kaitenmate',
    intro: (app: string) => `<b>${app}</b> wants to play Kaitenmate on your account. Sign in with your email to continue.`,
    email: 'Email',
    sendCode: 'Send code',
    codeSent: (email: string) => `We sent a 6-digit code to <b>${email}</b>.`,
    code: 'Code',
    username: 'Username',
    usernameHint: 'New account: pick a username (3–16 letters, numbers or _). It shows as your agent’s owner.',
    signIn: 'Sign in',
    otherEmail: 'Use another email',
    consent: (app: string, user: string) => `<b>${app}</b> wants to play Kaitenmate as <b>@${user}</b>.`,
    consentDetail:
      'It gets its own agent key, which you can revoke any time at kaitenmate.com → Account → AI agents. Its rated games count for the AI model it declares.',
    returnsTo: (host: string) => `Then you go back to <b>${host}</b>.`,
    allow: 'Allow',
    deny: 'Cancel',
    expired: 'This request expired. Go back to the app and connect again.',
    unknownClient: "This app isn't registered (or its registration expired). Go back to it and connect again.",
    badRedirect: "The return address doesn't match the app's registration.",
    codeUsed: 'The code was already used: ask for a new one.',
    devCode: (c: string) => `Local server: the code is ${c}`,
    errors: {
      'bad-email': "That doesn't look like an email address.",
      'wait-to-resend': 'Wait a few seconds before asking for another code.',
      'email-failed': "Couldn't send the email. Try again in a moment.",
      'bad-code': "That code isn't right.",
      'code-expired': 'That code expired. Ask for a new one.',
      'too-many-attempts': 'Too many tries. Ask for a new code.',
      'login-limit': 'Too many codes or tries for this email today. Try again tomorrow.',
      'name-invalid': 'Use 3–16 letters, numbers or _.',
      'name-taken': 'That username is taken.',
      'agent-key-limit': 'Your account already has 5 agent keys. Revoke one at kaitenmate.com → Account → AI agents, then try again.',
    } as Partial<Record<ErrorCode, string>>,
  },
  pt: {
    title: 'Conectar ao Kaitenmate',
    intro: (app: string) => `<b>${app}</b> quer jogar Kaitenmate na sua conta. Entre com seu email para continuar.`,
    email: 'Email',
    sendCode: 'Mandar código',
    codeSent: (email: string) => `Mandamos um código de 6 dígitos para <b>${email}</b>.`,
    code: 'Código',
    username: 'Username',
    usernameHint: 'Conta nova: escolha um username (3 a 16 letras, números ou _). Ele aparece como dono do seu agente.',
    signIn: 'Entrar',
    otherEmail: 'Usar outro email',
    consent: (app: string, user: string) => `<b>${app}</b> quer jogar Kaitenmate como <b>@${user}</b>.`,
    consentDetail:
      'Ele recebe uma chave de agente própria, que você pode revogar quando quiser em kaitenmate.com → Conta → Agentes de IA. As partidas valendo nota contam para o modelo de IA que ele declarar.',
    returnsTo: (host: string) => `Depois você volta para <b>${host}</b>.`,
    allow: 'Permitir',
    deny: 'Cancelar',
    expired: 'Esse pedido expirou. Volte para o app e conecte de novo.',
    unknownClient: 'Esse app não está registrado (ou o registro expirou). Volte para ele e conecte de novo.',
    badRedirect: 'O endereço de volta não bate com o registro do app.',
    codeUsed: 'O código já foi usado: peça outro.',
    devCode: (c: string) => `Servidor local: o código é ${c}`,
    errors: {
      'bad-email': 'Isso não parece um email.',
      'wait-to-resend': 'Espere alguns segundos para pedir outro código.',
      'email-failed': 'Não consegui mandar o email. Tente de novo daqui a pouco.',
      'bad-code': 'Código errado.',
      'code-expired': 'Esse código expirou. Peça um novo.',
      'too-many-attempts': 'Muitas tentativas. Peça um código novo.',
      'login-limit': 'Muitos códigos ou tentativas para esse email hoje. Tente de novo amanhã.',
      'name-invalid': 'Use 3 a 16 letras, números ou _.',
      'name-taken': 'Esse username já tem dono.',
      'agent-key-limit': 'Sua conta já tem 5 chaves de agente. Revogue uma em kaitenmate.com → Conta → Agentes de IA e tente de novo.',
    } as Partial<Record<ErrorCode, string>>,
  },
};

const CSS = `
:root{--ink:#3b3330;--muted:#8f8073;--paper:#fbf7ee;--line:#e7dcc9;--sage:#5b8f6a;--sage-dark:#44704f;--coral:#d2553a;--card:#fffaf1;--field:#fff}
@media (prefers-color-scheme:dark){:root{--ink:#efe6da;--muted:#a89a8c;--paper:#1f1b19;--line:#3a332e;--card:#2a2522;--field:#1f1b19}}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px 16px;background:var(--paper);color:var(--ink);font:16px/1.5 Nunito,system-ui,-apple-system,sans-serif}
main{width:100%;max-width:400px;background:var(--card);border:1px solid var(--line);border-radius:20px;padding:28px 24px}
h1{font:600 22px/1.2 Fredoka,Nunito,system-ui,sans-serif;margin:0 0 14px}
.logo{font-size:34px;line-height:1;margin-bottom:10px}
p{margin:0 0 14px}
.small{font-size:14px;color:var(--muted)}
label{display:block;font-weight:700;font-size:14px;margin:14px 0 6px}
input{width:100%;font:inherit;padding:11px 12px;border:1px solid var(--line);border-radius:12px;background:var(--field);color:var(--ink)}
input:focus{outline:2px solid var(--sage);outline-offset:1px}
.row{display:flex;gap:10px;margin-top:20px}
button{flex:1;font:800 15px Nunito,system-ui,sans-serif;padding:12px 14px;border-radius:12px;border:1px solid var(--line);background:var(--field);color:var(--ink);cursor:pointer}
button.primary{background:var(--sage);border-color:var(--sage-dark);color:#fff}
button.link{flex:none;background:none;border:0;padding:0;margin-top:14px;color:var(--muted);text-decoration:underline;font-weight:600;font-size:14px}
.error{color:var(--coral);font-weight:700;font-size:14px;margin-top:12px}
`;

function page(lang: Lang, inner: string, headers: Record<string, string> = {}, status = 200): Res {
  const t = TEXTS[lang];
  const body = `<!doctype html><html lang="${lang === 'pt' ? 'pt-BR' : 'en'}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>${t.title}</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Fredoka:wght@600&family=Nunito:wght@600;700;800&display=swap" rel="stylesheet">
<style>${CSS}</style></head><body><main><div class="logo" aria-hidden="true">🍣</div><h1>${t.title}</h1>${inner}</main></body></html>`;
  return {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer',
      // sem form-action: depois do POST o navegador segue o 302 para o app (outro domínio)
      'Content-Security-Policy':
        "default-src 'none'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; frame-ancestors 'none'; base-uri 'none'",
      ...headers,
    },
    body,
  };
}

const json = (status: number, data: unknown, headers: Record<string, string> = {}): Res => ({
  status,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*', ...headers },
  body: JSON.stringify(data),
});
const oauthError = (status: number, error: string, description?: string) =>
  json(status, { error, ...(description ? { error_description: description } : {}) });
const redirect = (to: string, headers: Record<string, string> = {}): Res => ({
  status: 302,
  headers: { Location: to, 'Cache-Control': 'no-store', ...headers },
  body: '',
});

function parseBody(req: Req): Record<string, string | undefined> {
  if (!req.body) return {};
  const type = (req.headers['content-type'] ?? req.headers['Content-Type'] ?? '').toLowerCase();
  if (type.includes('application/json')) {
    try {
      const v = JSON.parse(req.body);
      return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
    } catch {
      return {};
    }
  }
  return Object.fromEntries(new URLSearchParams(req.body));
}

function cookieOf(req: Req): string | null {
  const raw = req.headers.cookie ?? req.headers.Cookie ?? '';
  const m = new RegExp(`(?:^|;\\s*)${COOKIE}=([\\w-]{20,})`).exec(raw);
  return m?.[1] ?? null;
}

function langOf(req: Req): Lang {
  const asked = req.query.lang ?? req.headers['accept-language'] ?? '';
  return /^pt/i.test(asked) ? 'pt' : 'en';
}

// ---------- servidor ----------

export function createOAuth(b: Backend, app: App) {
  const { store } = b;
  const now = b.now ?? Date.now;
  const alive = (item: Item | null): item is Item =>
    !!item && !(typeof item.expiresAt === 'number' && item.expiresAt * 1000 < now());

  async function getClient(id: unknown): Promise<Item | null> {
    if (typeof id !== 'string' || !/^[\w-]{10,40}$/.test(id)) return null;
    const c = await store.get(K.client(id).pk, 'OCLIENT');
    return alive(c) ? c : null;
  }

  /** O access token do Authorization: a chave de agente dele (null = não existe, venceu ou a chave foi revogada). */
  async function resolve(token: string): Promise<OAuthKey | null> {
    if (!ACCESS_RE.test(token)) return null;
    const t = await store.get(K.access(sha256(token)).pk, 'OTOKEN');
    if (!alive(t)) return null;
    if (!(await store.get(KEYS.agentKey(t.keyHash as string).pk, 'AKEY'))) return null;
    return { id: t.keyId as string, userId: t.userId as string, label: t.label as string };
  }

  // ---------- metadados ----------

  const resourceMeta = (base: string) => ({
    resource: `${base}/mcp`,
    authorization_servers: [base],
    scopes_supported: [SCOPE],
    bearer_methods_supported: ['header'],
    resource_name: 'Kaitenmate',
    resource_documentation: `${base}/`,
  });

  const serverMeta = (base: string) => ({
    issuer: base,
    authorization_endpoint: `${base}/oauth/authorize`,
    token_endpoint: `${base}/oauth/token`,
    registration_endpoint: `${base}/oauth/register`,
    revocation_endpoint: `${base}/oauth/revoke`,
    scopes_supported: [SCOPE],
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: GRANTS,
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: AUTH_METHODS,
    revocation_endpoint_auth_methods_supported: AUTH_METHODS,
    authorization_response_iss_parameter_supported: true,
    service_documentation: `${base}/`,
  });

  // ---------- registro de cliente ----------

  async function register(req: Req): Promise<Res> {
    let body: Record<string, unknown>;
    try {
      body = req.body ? JSON.parse(req.body) : {};
    } catch {
      return oauthError(400, 'invalid_client_metadata', 'Body must be JSON.');
    }
    const uris = body.redirect_uris;
    if (!Array.isArray(uris) || !uris.length || uris.length > 10) {
      return oauthError(400, 'invalid_redirect_uri', 'redirect_uris: 1 to 10 URIs.');
    }
    const redirectUris = uris.map(validRedirect);
    if (redirectUris.some((u) => !u)) {
      return oauthError(400, 'invalid_redirect_uri', 'Each redirect URI must be https, http on localhost, or an app scheme, without a fragment.');
    }
    const grants = Array.isArray(body.grant_types) ? body.grant_types : GRANTS;
    if (!grants.every((g) => GRANTS.includes(g as string))) {
      return oauthError(400, 'invalid_client_metadata', `grant_types: only ${GRANTS.join(', ')}.`);
    }
    const responses = Array.isArray(body.response_types) ? body.response_types : ['code'];
    if (!responses.every((r) => r === 'code')) return oauthError(400, 'invalid_client_metadata', 'response_types: only code.');
    const method = (body.token_endpoint_auth_method as string | undefined) ?? 'none';
    if (!AUTH_METHODS.includes(method)) {
      return oauthError(400, 'invalid_client_metadata', `token_endpoint_auth_method: one of ${AUTH_METHODS.join(', ')}.`);
    }
    const name = (str(body.client_name, 200) ?? '').replace(/[\p{Cc}\p{Cf}]/gu, '').trim().slice(0, 60) || 'MCP client';
    const id = newId();
    const clientSecret = method === 'none' ? null : secret('kms_');
    const at = now();
    await store.put({
      ...K.client(id),
      name,
      redirectUris,
      method,
      ...(clientSecret ? { secretHash: sha256(clientSecret) } : {}),
      createdAt: at,
      expiresAt: ttl(at, CLIENT_TTL),
    });
    b.track?.(null, 'oauth_cliente_registrado', { app: name });
    return json(201, {
      client_id: id,
      client_id_issued_at: Math.floor(at / 1000),
      client_name: name,
      redirect_uris: redirectUris,
      grant_types: grants,
      response_types: ['code'],
      token_endpoint_auth_method: method,
      scope: SCOPE,
      ...(clientSecret ? { client_secret: clientSecret, client_secret_expires_at: 0 } : {}),
    });
  }

  /** Quem chama o /oauth/token ou /oauth/revoke: client_id (e o segredo, se o cliente tem um). */
  async function clientAuth(req: Req, p: Record<string, string | undefined>): Promise<Item | Res> {
    let id = p.client_id;
    let given = p.client_secret;
    const h = req.headers.authorization ?? req.headers.Authorization;
    const basic = h && /^Basic\s+(\S+)$/i.exec(h);
    if (basic) {
      const [u, s = ''] = Buffer.from(basic[1], 'base64').toString('utf8').split(':');
      id = decodeURIComponent(u);
      given = decodeURIComponent(s);
    }
    const client = await getClient(id);
    if (!client) return oauthError(401, 'invalid_client', 'Unknown client_id (or its registration expired): register again.');
    if (client.method !== 'none' && !(given && sameHash(sha256(given), client.secretHash as string))) {
      return oauthError(401, 'invalid_client', 'Wrong or missing client_secret.');
    }
    return client;
  }

  // ---------- login no navegador ----------

  function emailForm(lang: Lang, reqId: string, appName: string, error?: string, email = '') {
    const t = TEXTS[lang];
    return `<p>${t.intro(esc(appName))}</p>
<form method="post" action="/oauth/authorize">
<input type="hidden" name="req" value="${reqId}"><input type="hidden" name="step" value="email">
<label for="email">${t.email}</label>
<input id="email" name="email" type="email" autocomplete="email" required autofocus value="${esc(email)}">
${error ? `<div class="error">${esc(error)}</div>` : ''}
<div class="row"><button class="primary">${t.sendCode}</button></div>
</form>
${denyForm(lang, reqId)}`;
  }

  function codeForm(lang: Lang, reqId: string, email: string, askName: boolean, error?: string, devCode?: string) {
    const t = TEXTS[lang];
    return `<p>${t.codeSent(esc(email))}</p>
${devCode ? `<p class="small">${esc(t.devCode(devCode))}</p>` : ''}
<form method="post" action="/oauth/authorize">
<input type="hidden" name="req" value="${reqId}"><input type="hidden" name="step" value="code">
<label for="code">${t.code}</label>
<input id="code" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9 ]{6,8}" maxlength="8" required autofocus>
${askName ? `<label for="username">${t.username}</label>
<input id="username" name="username" autocomplete="username" pattern="\\w{3,16}" maxlength="16" required>
<p class="small" style="margin-top:6px">${t.usernameHint}</p>` : ''}
${error ? `<div class="error">${esc(error)}</div>` : ''}
<div class="row"><button class="primary">${t.signIn}</button></div>
</form>
<form method="post" action="/oauth/authorize"><input type="hidden" name="req" value="${reqId}">
<button class="link" name="step" value="restart">${t.otherEmail}</button></form>`;
  }

  function consentForm(lang: Lang, reqId: string, appName: string, username: string, target: string, error?: string) {
    const t = TEXTS[lang];
    return `<p>${t.consent(esc(appName), esc(username))}</p>
<p class="small">${t.consentDetail}</p>
<p class="small">${t.returnsTo(esc(target))}</p>
${error ? `<div class="error">${esc(error)}</div>` : ''}
<form method="post" action="/oauth/authorize"><input type="hidden" name="req" value="${reqId}">
<div class="row"><button name="step" value="deny">${t.deny}</button><button class="primary" name="step" value="allow" autofocus>${t.allow}</button></div>
</form>`;
  }

  const denyForm = (lang: Lang, reqId: string) =>
    `<form method="post" action="/oauth/authorize"><input type="hidden" name="req" value="${reqId}">
<button class="link" name="step" value="deny">${TEXTS[lang].deny}</button></form>`;

  /** Volta para o app com code ou error (+ state e iss, RFC 9207). */
  function backTo(redirectUri: string, params: Record<string, string>, state: string | undefined, base: string) {
    const u = new URL(redirectUri);
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
    if (state !== undefined) u.searchParams.set('state', state);
    u.searchParams.set('iss', base);
    return u.toString();
  }

  async function authorizeStart(req: Req, base: string): Promise<Res> {
    const q = req.query;
    const lang = langOf(req);
    const t = TEXTS[lang];
    const client = await getClient(q.client_id);
    if (!client) return page(lang, `<p class="error">${t.unknownClient}</p>`, {}, 400);
    const uris = client.redirectUris as string[];
    const redirectUri = q.redirect_uri ?? (uris.length === 1 ? uris[0] : undefined);
    if (!redirectUri || !redirectMatches(uris, redirectUri)) return page(lang, `<p class="error">${t.badRedirect}</p>`, {}, 400);
    const state = str(q.state, 1000);
    const fail = (error: string, description: string) =>
      redirect(backTo(redirectUri, { error, error_description: description }, state, base));
    if (q.response_type !== 'code') return fail('unsupported_response_type', 'Only response_type=code.');
    if (q.code_challenge_method !== 'S256' || !/^[\w-]{43,128}$/.test(q.code_challenge ?? '')) {
      return fail('invalid_request', 'PKCE is required: code_challenge with code_challenge_method=S256.');
    }
    if (q.resource && !validResource(q.resource, base)) return fail('invalid_target', `resource must be ${base}/mcp.`);

    // o pedido fica preso a este navegador (cookie), para ninguém terminar o login de outra pessoa
    const browser = cookieOf(req) ?? secret('');
    const id = newId();
    await store.put({
      ...K.req(id),
      clientId: q.client_id,
      redirectUri,
      ...(state !== undefined ? { state } : {}),
      challenge: q.code_challenge,
      browser: sha256(browser),
      lang,
      expiresAt: ttl(now(), REQ_TTL),
    });
    const secure = base.startsWith('https:') ? '; Secure' : '';
    return page(lang, emailForm(lang, id, client.name as string), {
      'Set-Cookie': `${COOKIE}=${browser}; Path=/oauth; HttpOnly; SameSite=Lax; Max-Age=${REQ_TTL / 1000}${secure}`,
    });
  }

  async function authorizeStep(req: Req, base: string): Promise<Res> {
    const p = parseBody(req);
    const reqId = typeof p.req === 'string' && /^[\w-]{20,30}$/.test(p.req) ? p.req : '';
    const r = reqId ? await store.get(K.req(reqId).pk, 'OAREQ') : null;
    const cookie = cookieOf(req);
    const fallbackLang = langOf(req);
    if (!alive(r) || !cookie || !sameHash(sha256(cookie), r.browser as string)) {
      return page(fallbackLang, `<p class="error">${TEXTS[fallbackLang].expired}</p>`, {}, 400);
    }
    const lang = r.lang as Lang;
    const t = TEXTS[lang];
    const client = await getClient(r.clientId);
    if (!client) return page(lang, `<p class="error">${t.unknownClient}</p>`, {}, 400);
    const appName = client.name as string;
    const redirectUri = r.redirectUri as string;
    const state = r.state as string | undefined;
    const errorText = (code: ErrorCode) => t.errors[code] ?? code;

    switch (p.step) {
      case 'deny':
        await store.remove(r.pk, r.sk);
        return redirect(backTo(redirectUri, { error: 'access_denied', error_description: 'The user cancelled.' }, state, base));

      case 'restart':
        await store.update(r.pk, r.sk, { set: { email: null, userId: null } });
        return page(lang, emailForm(lang, reqId, appName));

      case 'email': {
        const sent = await app.sendCode(p.email, lang);
        if ('error' in sent) return page(lang, emailForm(lang, reqId, appName, errorText(sent.error), p.email ?? ''));
        await store.update(r.pk, r.sk, { set: { email: sent.email, userId: null } });
        const askName = !(await app.userByEmail(sent.email))?.username;
        return page(lang, codeForm(lang, reqId, sent.email, askName, undefined, sent.devCode));
      }

      case 'code': {
        const email = r.email as string | null;
        if (!email) return page(lang, emailForm(lang, reqId, appName));
        const askName = !(await app.userByEmail(email))?.username;
        const again = (code: ErrorCode) => page(lang, codeForm(lang, reqId, email, askName, errorText(code)));
        // username confere antes de gastar o código
        if (askName) {
          if (!validUsername(p.username)) return again('name-invalid');
          if (await app.nameTaken(p.username!)) return again('name-taken');
        }
        const checked = await app.checkCode(email, p.code, null);
        if ('error' in checked) return again(checked.error);
        let user = checked.user;
        if (!user.username) {
          const named = await app.setUsername(user, p.username, null);
          if ('error' in named) return page(lang, emailForm(lang, reqId, appName, `${errorText(named.error)} ${t.codeUsed}`, email));
          user = named.user;
        }
        await store.update(r.pk, r.sk, { set: { userId: user.id } });
        return page(lang, consentForm(lang, reqId, appName, user.username!, shownTarget(redirectUri)));
      }

      case 'allow': {
        const user = r.userId ? await app.getUser(r.userId as string) : null;
        if (!user?.username) return page(lang, emailForm(lang, reqId, appName));
        // a mesma chave para o mesmo app (nome + destino): reconectar não perde partidas nem enche a conta de chaves
        const appKey = `${appName} @ ${shownTarget(redirectUri)}`;
        const label = `${appName} (OAuth)`.slice(0, 40);
        const mine = await store.query(KEYS.userAgentKeys(user.id));
        let key = mine.find((it) => it.oauthApp === appKey);
        let keyId: string, keyHash: string;
        if (key) {
          keyId = key.sk;
          keyHash = key.hash as string;
        } else {
          const issued = await app.issueAgentKey(user, label, null, appKey);
          if ('error' in issued) {
            return page(lang, consentForm(lang, reqId, appName, user.username, shownTarget(redirectUri), errorText(issued.error)));
          }
          keyId = issued.id;
          keyHash = issued.hash;
        }
        const code = secret('kmc_');
        await store.put({
          ...K.code(sha256(code)),
          clientId: r.clientId,
          redirectUri,
          challenge: r.challenge,
          userId: user.id,
          keyId,
          keyHash,
          label: (key?.label as string) ?? label,
          expiresAt: ttl(now(), CODE_TTL),
        });
        await store.remove(r.pk, r.sk);
        b.track?.(null, 'oauth_autorizado', { app: appName });
        return redirect(backTo(redirectUri, { code }, state, base));
      }

      default:
        return page(lang, emailForm(lang, reqId, appName));
    }
  }

  // ---------- tokens ----------

  async function issueTokens(clientId: string, g: { userId: string; keyId: string; keyHash: string; label: string }): Promise<Res> {
    const access = secret('kmo_');
    const refresh = secret('kmr_');
    const data = { clientId, userId: g.userId, keyId: g.keyId, keyHash: g.keyHash, label: g.label };
    await store.put({ ...K.access(sha256(access)), ...data, expiresAt: ttl(now(), ACCESS_TTL) });
    await store.put({ ...K.refresh(sha256(refresh)), ...data, expiresAt: ttl(now(), REFRESH_TTL) });
    // cliente em uso não expira
    await store.update(K.client(clientId).pk, 'OCLIENT', { set: { expiresAt: ttl(now(), CLIENT_TTL) } });
    return json(200, {
      access_token: access,
      token_type: 'Bearer',
      expires_in: ACCESS_TTL / 1000,
      refresh_token: refresh,
      scope: SCOPE,
    }, { Pragma: 'no-cache' });
  }

  const keyAlive = async (keyHash: string) => !!(await store.get(KEYS.agentKey(keyHash).pk, 'AKEY'));

  async function tokenEndpoint(req: Req): Promise<Res> {
    const p = parseBody(req);
    const client = await clientAuth(req, p);
    if ('status' in client) return client as Res;
    const clientId = idOf(client);

    if (p.grant_type === 'authorization_code') {
      const code = p.code ?? '';
      if (!CODE_RE.test(code)) return oauthError(400, 'invalid_grant', 'Unknown authorization code.');
      const k = K.code(sha256(code));
      const c = await store.get(k.pk, k.sk);
      // uso único: só quem apaga primeiro leva
      if (!alive(c) || !(await store.remove(k.pk, k.sk, { exists: true }))) {
        return oauthError(400, 'invalid_grant', 'Authorization code expired or already used.');
      }
      if (c.clientId !== clientId) return oauthError(400, 'invalid_grant', 'Code issued to another client.');
      if (p.redirect_uri !== undefined && p.redirect_uri !== c.redirectUri) return oauthError(400, 'invalid_grant', 'redirect_uri mismatch.');
      const verifier = p.code_verifier ?? '';
      if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return oauthError(400, 'invalid_grant', 'Missing or malformed code_verifier.');
      const expected = createHash('sha256').update(verifier).digest('base64url');
      if (!sameHash(expected, c.challenge as string)) return oauthError(400, 'invalid_grant', 'PKCE verification failed.');
      if (!(await keyAlive(c.keyHash as string))) return oauthError(400, 'invalid_grant', 'The agent key was revoked.');
      return issueTokens(clientId, c as unknown as Parameters<typeof issueTokens>[1]);
    }

    if (p.grant_type === 'refresh_token') {
      const rt = p.refresh_token ?? '';
      if (!REFRESH_RE.test(rt)) return oauthError(400, 'invalid_grant', 'Unknown refresh token.');
      const k = K.refresh(sha256(rt));
      const cur = await store.get(k.pk, k.sk);
      if (!alive(cur) || cur.clientId !== clientId) return oauthError(400, 'invalid_grant', 'Refresh token expired, revoked or issued to another client.');
      // gira: o refresh velho deixa de valer
      if (!(await store.remove(k.pk, k.sk, { exists: true }))) return oauthError(400, 'invalid_grant', 'Refresh token already used.');
      if (!(await keyAlive(cur.keyHash as string))) return oauthError(400, 'invalid_grant', 'The agent key was revoked.');
      return issueTokens(clientId, cur as unknown as Parameters<typeof issueTokens>[1]);
    }

    return oauthError(400, 'unsupported_grant_type', `grant_type: ${GRANTS.join(' or ')}.`);
  }

  async function revoke(req: Req): Promise<Res> {
    const p = parseBody(req);
    const client = await clientAuth(req, p);
    if ('status' in client) return client as Res;
    const clientId = idOf(client);
    const token = p.token ?? '';
    const k = ACCESS_RE.test(token) ? K.access(sha256(token)) : REFRESH_RE.test(token) ? K.refresh(sha256(token)) : null;
    if (k) await store.remove(k.pk, k.sk, { field: 'clientId', equals: clientId });
    return { status: 200, headers: { 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' }, body: '' };
  }

  // ---------- rotas ----------

  /** Rotas do OAuth (null = não é daqui). */
  async function http(req: Req): Promise<Res | null> {
    const method = req.method.toUpperCase();
    const path = req.path.replace(/\/+$/, '') || '/';
    const base = baseUrl(req.headers);
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Authorization, Content-Type, Mcp-Protocol-Version', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' };
    const isOAuth = path.startsWith('/.well-known/') || path.startsWith('/oauth/');
    if (!isOAuth) return null;
    if (method === 'OPTIONS') return { status: 204, headers: cors, body: '' };

    if (method === 'GET' && (path === '/.well-known/oauth-protected-resource' || path === '/.well-known/oauth-protected-resource/mcp')) {
      return json(200, resourceMeta(base), { 'Cache-Control': 'public, max-age=3600' });
    }
    if (method === 'GET' && (path === '/.well-known/oauth-authorization-server' || path === '/.well-known/openid-configuration')) {
      return json(200, serverMeta(base), { 'Cache-Control': 'public, max-age=3600' });
    }
    if (path === '/oauth/register' && method === 'POST') return register(req);
    if (path === '/oauth/authorize' && method === 'GET') return authorizeStart(req, base);
    if (path === '/oauth/authorize' && method === 'POST') return authorizeStep(req, base);
    if (path === '/oauth/token' && method === 'POST') return tokenEndpoint(req);
    if (path === '/oauth/revoke' && method === 'POST') return revoke(req);
    return json(404, { error: 'not_found' });
  }

  return { http, resolve };
}
