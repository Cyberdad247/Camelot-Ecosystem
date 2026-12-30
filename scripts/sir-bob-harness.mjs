#!/usr/bin/env node
// SPDX-License-Identifier: MIT
/**
 * Sir BoB Master LLM Harness — Lisa's Custom Keychains (lisascustomkeychains.com)
 * Global Law 6 Compliant (Zero Python — Native Node ESM).
 *
 * Uses Sir BoB's current dual-path LLM stack as the Master Harness:
 *   Primary  : nvidia/nemotron-3.5-lightning:free (OpenRouter via bob-gateway :8102)
 *   Fallback : qwen3-4b (local llama-server :8101)
 *   Mesh Link: Bifrost Bridge Omni-Router (:3001)
 *
 * Strictly gated to Master Number ONLY: +12166730143 (Queen Lisa).
 *
 * Usage:
 *   node scripts/sir-bob-harness.mjs --sender +12166730143 --rune //BOB_STATUS
 *   node scripts/sir-bob-harness.mjs --sender +12166730143 --rune //BOB_TRIAGE
 *   node scripts/sir-bob-harness.mjs --sender +12166730143 --rune "//BOB_DRAFT spring macrame"
 *   node scripts/sir-bob-harness.mjs --list
 */

export const MASTER_NUMBER = '+12166730143';
export const STOREFRONT_URL = 'https://lisascustomkeychains.com';
export const BOB_GATEWAY_URL = process.env.BOB_GATEWAY_URL || 'https://bob.lisascustomkeychains.com';

export const SMS_TOKEN_RULES = {
  maxInboundTokens: 128,
  maxInboundChars: 512,
  maxOutputTokens: 160,
  maxOutputChars: 480,
  rollingHistoryTurns: 6,
  dailyTokenCap: 12000,
  dailySmsCap: 60,
  softWarningPct: 80,
};

export const HITL_ACTION_REGEX =
  /\b(publish|post\s+live|change\s+price|update\s+price|refund|spend|ad\s+budget|deploy|delete|broadcast|text\s+customer|blast\s+sms)\b/i;

export const RUNIC_WORKFLOWS = {
  '//BOB_STATUS': {
    symbolect: '|🛡️⊗(⚡🌐)⟩ ⟨Omega:BoB_Status⟩',
    description: 'Live storefront HTTP/CSP health + bob-gateway + Bifrost Omni-Router :3001 status',
  },
  '//BOB_TRIAGE': {
    symbolect: '|🛡️⊗(🔍⚡)⟩ ⟨Omega:BoB_Triage⟩',
    description: 'Parallel storefront route audit synthesized by Sir BoB Master LLM',
  },
  '//BOB_QUOTES': {
    symbolect: '|🛡️⊗(📋💎)⟩ ⟨Omega:BoB_Quotes⟩',
    description: 'Fetch recent bulk/corporate quote requests and draft replies for Lisa',
  },
  '//BOB_DRAFT': {
    symbolect: '|🛡️⊗(✍️🎨)⟩ ⟨Omega:BoB_Draft⟩',
    description: 'Generate an artisan, emoji-free hand-woven macrame social post draft',
  },
  '//BOB_SYNC': {
    symbolect: '|🛡️⊗(📅🔄)⟩ ⟨Omega:BoB_Sync⟩',
    description: 'Check or trigger pop-up calendar sync and storefront config parity',
  },
  '//BOB_CATALOG': {
    symbolect: '|🛡️⊗(🧶📦)⟩ ⟨Omega:BoB_Catalog⟩',
    description: 'Inspect live storefront hero copy and featured product slots',
  },
  '//BOB_RUNES': {
    symbolect: '|🛡️⊗(📜⚡)⟩ ⟨Omega:BoB_Runes⟩',
    description: 'List all Master-Number-Only Runic Symbolect commands for Queen Lisa',
  },
  '//BOB_BUDGET': {
    symbolect: '|🛡️⊗(📊⚡)⟩ ⟨Omega:BoB_Budget⟩',
    description: 'Zero-token readout of SMS token rules and daily cap governance',
  },
};

export function normalizePhone(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length === 10) return `+1${digits}`;
  return digits ? `+${digits}` : '';
}

export function assertMasterAuthority(sender) {
  const normalized = normalizePhone(sender);
  if (normalized !== MASTER_NUMBER) {
    return {
      authorized: false,
      sender: normalized,
      error: `ACCESS DENIED: Only Master Number ${MASTER_NUMBER} may invoke Sir BoB Runic Harness.`,
    };
  }
  return { authorized: true, sender: normalized };
}

async function safeFetchJson(url, opts = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs || 10000);
  try {
    const res = await fetch(url, { ...opts, signal: controller.signal });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    return { ok: res.ok, status: res.status, headers: Object.fromEntries(res.headers.entries()), json, text };
  } catch (err) {
    return { ok: false, status: 0, error: String(err) };
  } finally {
    clearTimeout(timer);
  }
}

async function askMasterLlm(prompt, catalog = '') {
  const apiKey = process.env.BOB_API_KEY || process.env.BOB_GATEWAY_API_KEY || '';
  if (!apiKey) {
    return { ok: false, reply: 'BOB_API_KEY not set in local environment; returning raw telemetry.' };
  }
  const res = await safeFetchJson(`${BOB_GATEWAY_URL.replace(/\/$/, '')}/chat`, {
    method: 'POST',
    timeoutMs: 30000,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      messages: [{ role: 'user', content: prompt }],
      catalog,
      persona: 'owner',
    }),
  });
  if (!res.ok || !res.json?.reply) {
    return { ok: false, reply: `Master LLM gateway returned HTTP ${res.status}` };
  }
  return { ok: true, reply: res.json.reply };
}

export async function dispatchRune(sender, rawInput) {
  const auth = assertMasterAuthority(sender);
  if (!auth.authorized) {
    return { ok: false, status: 'rejected_non_master', ...auth };
  }

  const trimmed = String(rawInput || '').trim();
  const [rawCmd, ...rest] = trimmed.split(/\s+/);
  const cmd = rawCmd.toUpperCase();
  const arg = rest.join(' ').trim();

  if (!RUNIC_WORKFLOWS[cmd]) {
    return {
      ok: false,
      status: 'unknown_rune',
      reply: `Unknown rune ${cmd}. Available: ${Object.keys(RUNIC_WORKFLOWS).join(', ')}`,
    };
  }

  if (cmd === '//BOB_RUNES') {
    const lines = Object.entries(RUNIC_WORKFLOWS).map(([k, v]) => `${k} ${v.symbolect} — ${v.description}`);
    return { ok: true, rune: cmd, symbolect: RUNIC_WORKFLOWS[cmd].symbolect, reply: lines.join('\n') };
  }

  if (cmd === '//BOB_BUDGET') {
    return {
      ok: true,
      rune: cmd,
      symbolect: RUNIC_WORKFLOWS[cmd].symbolect,
      rules: SMS_TOKEN_RULES,
      reply: `SMS Token Governance: max ${SMS_TOKEN_RULES.maxInboundTokens} in / ${SMS_TOKEN_RULES.maxOutputTokens} out tokens per text, ${SMS_TOKEN_RULES.rollingHistoryTurns}-turn history, ${SMS_TOKEN_RULES.dailyTokenCap} tokens/day hard cap, ${SMS_TOKEN_RULES.dailySmsCap} SMS/day.`,
    };
  }

  if (HITL_ACTION_REGEX.test(arg)) {
    return {
      ok: false,
      status: 'hitl_required',
      rune: cmd,
      reply: `HITL GATE ACTIVE: "${arg}" requires explicit Master Number //GO confirmation before execution.`,
    };
  }

  if (cmd === '//BOB_STATUS') {
    const [site, gw] = await Promise.all([
      safeFetchJson(STOREFRONT_URL, { method: 'HEAD' }),
      safeFetchJson(`${BOB_GATEWAY_URL.replace(/\/$/, '')}/health`),
    ]);
    const summary = {
      storefrontHttp: site.status,
      cspActive: Boolean(site.headers?.['content-security-policy']),
      bobGatewayOk: Boolean(gw.json?.ok),
      model: gw.json?.model || 'unknown',
      bifrostOmniRouter: gw.json?.bifrost_bridge || null,
      ownerAuthEnforced: Boolean(gw.json?.owner_auth_enforced),
    };
    const llm = await askMasterLlm(
      `Summarize this live Lisa's Custom Keychains health snapshot for Queen Lisa in 2 crisp sentences (no emojis): ${JSON.stringify(summary)}`,
    );
    return {
      ok: true,
      rune: cmd,
      symbolect: RUNIC_WORKFLOWS[cmd].symbolect,
      telemetry: summary,
      reply: llm.ok ? llm.reply : JSON.stringify(summary),
    };
  }

  if (cmd === '//BOB_TRIAGE') {
    const paths = ['/', '/customize', '/sports', '/blog', '/sitemap.xml', '/robots.txt', '/api/storefront-config'];
    const checks = await Promise.all(
      paths.map(async (p) => {
        const r = await safeFetchJson(`${STOREFRONT_URL}${p}`, { method: 'HEAD' });
        return { path: p, http: r.status };
      }),
    );
    const gw = await safeFetchJson(`${BOB_GATEWAY_URL.replace(/\/$/, '')}/health`);
    const report = { routes: checks, gateway: gw.json || { status: gw.status } };
    const llm = await askMasterLlm(
      `Triage this live storefront route report for Queen Lisa in under 60 words (no emojis), flagging any non-200 route: ${JSON.stringify(report)}`,
    );
    return {
      ok: true,
      rune: cmd,
      symbolect: RUNIC_WORKFLOWS[cmd].symbolect,
      telemetry: report,
      reply: llm.ok ? llm.reply : JSON.stringify(report),
    };
  }

  if (cmd === '//BOB_QUOTES') {
    const apiKey = process.env.BOB_API_KEY || process.env.BOB_GATEWAY_API_KEY || '';
    if (!apiKey) {
      return { ok: false, rune: cmd, reply: 'BOB_API_KEY is required to read private quote requests.' };
    }
    const q = await safeFetchJson(`${BOB_GATEWAY_URL.replace(/\/$/, '')}/quotes`, {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    const quotes = Array.isArray(q.json?.quotes) ? q.json.quotes.slice(0, 5) : [];
    const llm = await askMasterLlm(
      quotes.length
        ? `Summarize these recent Lisa's Custom Keychains bulk quotes for Queen Lisa in under 90 words (no emojis): ${JSON.stringify(quotes)}`
        : 'Tell Queen Lisa in one warm sentence (no emojis) that there are currently zero pending bulk quote requests.',
    );
    return { ok: true, rune: cmd, symbolect: RUNIC_WORKFLOWS[cmd].symbolect, count: quotes.length, reply: llm.reply };
  }

  if (cmd === '//BOB_DRAFT') {
    const topic = arg || 'hand-woven macrame keychains and handmade heart bead earrings';
    const llm = await askMasterLlm(
      `Draft one warm, artisan Instagram caption (under 80 words, plain sentences, no emojis) for Lisa's Custom Keychains about: ${topic}. End with lisascustomkeychains.com.`,
    );
    return { ok: llm.ok, rune: cmd, symbolect: RUNIC_WORKFLOWS[cmd].symbolect, reply: llm.reply };
  }

  if (cmd === '//BOB_SYNC') {
    const cal = await safeFetchJson(`${STOREFRONT_URL}/api/calendar/sync`);
    return {
      ok: cal.ok,
      rune: cmd,
      symbolect: RUNIC_WORKFLOWS[cmd].symbolect,
      telemetry: cal.json,
      reply: cal.json?.configured
        ? 'Calendar sync is configured and ready.'
        : `Calendar sync status: ${cal.json?.hint || 'GOOGLE_CALENDAR_ICS_URL not configured.'}`,
    };
  }

  if (cmd === '//BOB_CATALOG') {
    const cfg = await safeFetchJson(`${STOREFRONT_URL}/api/storefront-config`);
    const slots = cfg.json?.productSlots?.length ?? 0;
    const hero = cfg.json?.hero?.headlineTop ? `${cfg.json.hero.headlineTop} ${cfg.json.hero.headlineAccent || ''}`.trim() : 'Default hero';
    return {
      ok: cfg.ok,
      rune: cmd,
      symbolect: RUNIC_WORKFLOWS[cmd].symbolect,
      telemetry: { hero, productSlots: slots },
      reply: `Storefront catalog live — Hero: "${hero}", configured product slots: ${slots}.`,
    };
  }

  return { ok: false, rune: cmd, reply: 'Unhandled rune.' };
}

// CLI entrypoint
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/'))) {
  const args = process.argv.slice(2);
  if (args.includes('--list')) {
    console.log(JSON.stringify({ masterNumber: MASTER_NUMBER, workflows: RUNIC_WORKFLOWS }, null, 2));
    process.exit(0);
  }
  const senderIdx = args.indexOf('--sender');
  const runeIdx = args.indexOf('--rune');
  const sender = senderIdx >= 0 ? args[senderIdx + 1] : '';
  const rune = runeIdx >= 0 ? args[runeIdx + 1] : '//BOB_RUNES';
  const result = await dispatchRune(sender, rune);
  console.log(JSON.stringify(result, null, 2));
  process.exit(result.ok ? 0 : 1);
}
