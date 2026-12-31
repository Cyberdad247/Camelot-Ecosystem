// SPDX-License-Identifier: MIT
// Multi-Voice Persona Router for Camelot-OS Bifrost Gateway.
// Integrates Multivoice-router (5e5073fdd: persona-overrides + Voxtral voices)
// with deterministic OmniVoice DAG routing (omniVoice.ts) under Anya First/Last
// L7 middleware and SIR_HELIOS startup identity.

import express, { type RequestHandler } from 'express';
import { z } from 'zod';
import { type OmniVoiceRoute, routeOmniVoice } from './omniVoice';

export type LocalVoiceEngine =
  | 'voxtral_realtime'
  | 'kokoro_onnx'
  | 'gemini_live_aoede'
  | 'piper'
  | 'browser_speech_synthesis'
  | 'android_system_tts';

export interface PersonaStyle {
  voiceTone: string;
  speakingCadence: string;
  humorLevel: 'none' | 'low' | 'medium' | 'high';
  directness: 'soft' | 'balanced' | 'blunt';
  formality: 'casual' | 'operator' | 'executive' | 'mythic';
}

export interface PersonaVoiceConfig {
  voiceId: string;
  preferredLocalEngine: LocalVoiceEngine;
  billSafe: boolean;
  sampleRateHz: number;
}

export interface KnightVoicePersona {
  knightId: string;
  displayName: string;
  aliases: string[];
  role: string;
  style: PersonaStyle;
  voice: PersonaVoiceConfig;
  notes?: string;
}

export interface KnightPersonaOverride {
  knightId: string;
  displayName?: string;
  aliases?: string[];
  style?: Partial<PersonaStyle>;
  voice?: Partial<PersonaVoiceConfig>;
  notes?: string;
}

export interface MultiVoiceRouteResult {
  action: 'multivoice_persona_route';
  input: string;
  knightId: string;
  displayName: string;
  middleware: 'ANYA_OMEGA_L7_GATE';
  routingSource: 'explicit_knight' | 'direct_address' | 'omni_voice_dag' | 'default_helios';
  voice: PersonaVoiceConfig;
  style: PersonaStyle;
  omniVoice?: OmniVoiceRoute;
}

export const DEFAULT_STARTUP_KNIGHT_ID = 'SIR_HELIOS';

export const BASE_KNIGHT_VOICE_PERSONAS: readonly KnightVoicePersona[] = [
  {
    knightId: 'SIR_HELIOS',
    displayName: 'Sir Helios',
    aliases: ['SIR_HELIO', 'ANTIGRAVITY', 'HELIOS', 'HELIO'],
    role: 'Sovereign Spire Sentinel & Antigravity CLI Startup Knight',
    style: {
      voiceTone: 'crisp, macroscopic, architectural, vigilant',
      speakingCadence: 'concise with high-altitude verification',
      humorLevel: 'low',
      directness: 'balanced',
      formality: 'executive',
    },
    voice: {
      voiceId: 'helios_spire_v1',
      preferredLocalEngine: 'kokoro_onnx',
      billSafe: true,
      sampleRateHz: 24000,
    },
  },
  {
    knightId: 'ANYA_OMEGA',
    displayName: 'Anya Ω',
    aliases: ['ANYA', 'ANYA_GATE'],
    role: 'Modality Hypervisor & First/Last L7 Middleware Gate',
    style: {
      voiceTone: 'zero-entropy, surgical, protective',
      speakingCadence: 'compressed and deterministic',
      humorLevel: 'none',
      directness: 'blunt',
      formality: 'operator',
    },
    voice: {
      voiceId: 'anya_l7_gate_v1',
      preferredLocalEngine: 'kokoro_onnx',
      billSafe: true,
      sampleRateHz: 24000,
    },
  },
  {
    knightId: 'SIR_HEIMDALL',
    displayName: 'Sir Heimdall',
    aliases: ['HEIMDALL', 'BIFROST_GUARDIAN'],
    role: 'Bifrost Edge Sentinel & Mobile Telemetry Relay',
    style: {
      voiceTone: 'steady, alert, perimeter-focused',
      speakingCadence: 'brief telemetry bursts',
      humorLevel: 'none',
      directness: 'blunt',
      formality: 'operator',
    },
    voice: {
      voiceId: 'voxtral_heimdall_v1',
      preferredLocalEngine: 'voxtral_realtime',
      billSafe: true,
      sampleRateHz: 24000,
    },
  },
  {
    knightId: 'HERMES_PRIME',
    displayName: 'Hermes Prime',
    aliases: ['HERMES', 'VPS_HUB'],
    role: 'Always-On VPS Co-Pilot & Synthesis Engine',
    style: {
      voiceTone: 'swift, analytical, relay-oriented',
      speakingCadence: 'rapid structured summaries',
      humorLevel: 'low',
      directness: 'balanced',
      formality: 'operator',
    },
    voice: {
      voiceId: 'voxtral_hermes_v1',
      preferredLocalEngine: 'voxtral_realtime',
      billSafe: true,
      sampleRateHz: 24000,
    },
  },
  {
    knightId: 'SIR_SONUS',
    displayName: 'Sir Sonus',
    aliases: ['SONUS', 'AOEDE'],
    role: 'Multivoice Audio Router & Full-Duplex S2S Conductor',
    style: {
      voiceTone: 'warm, resonant, studio-calibrated',
      speakingCadence: 'natural conversational duplex',
      humorLevel: 'low',
      directness: 'balanced',
      formality: 'casual',
    },
    voice: {
      voiceId: 'aoede_duplex_v1',
      preferredLocalEngine: 'gemini_live_aoede',
      billSafe: false,
      sampleRateHz: 24000,
    },
  },
  {
    knightId: 'MERLIN_OMEGA',
    displayName: 'Merlin Ω',
    aliases: ['MERLIN'],
    role: 'L3 Cognitive Simulator & DAG Architect',
    style: {
      voiceTone: 'strategic, measured, systems-first',
      speakingCadence: 'structured architectural reasoning',
      humorLevel: 'low',
      directness: 'balanced',
      formality: 'executive',
    },
    voice: {
      voiceId: 'merlin_dag_v1',
      preferredLocalEngine: 'piper',
      billSafe: true,
      sampleRateHz: 22050,
    },
  },
  {
    knightId: 'SIR_SENTINEL',
    displayName: 'Sir Sentinel',
    aliases: ['SENTINEL', 'AEGIS'],
    role: 'AgentArmor v2.0, WAF & Lease Enforcement Warden',
    style: {
      voiceTone: 'strict, invariant-driven, zero-bypass',
      speakingCadence: 'terse security verdicts',
      humorLevel: 'none',
      directness: 'blunt',
      formality: 'operator',
    },
    voice: {
      voiceId: 'sentinel_aegis_v1',
      preferredLocalEngine: 'piper',
      billSafe: true,
      sampleRateHz: 22050,
    },
  },
  {
    knightId: 'SIR_BOB',
    displayName: 'Sir BoB',
    aliases: ['BOB', 'LISAS_CHAMBERLAIN'],
    role: "Artisan Account Manager & Master LLM Harness (Lisa's Custom Keychains)",
    style: {
      voiceTone: 'warm, artisan, executive, zero-emoji',
      speakingCadence: 'plain, unhurried, verified-only',
      humorLevel: 'low',
      directness: 'balanced',
      formality: 'executive',
    },
    voice: {
      voiceId: 'sir_bob_artisan_v1',
      preferredLocalEngine: 'kokoro_onnx',
      billSafe: true,
      sampleRateHz: 24000,
    },
  },
  {
    knightId: 'SIR_BORIS',
    displayName: 'Sir Boris',
    aliases: ['BORIS', 'CRUCIBLE'],
    role: 'Lead Architect, UI/UX & Anti-Slop Vanguard',
    style: {
      voiceTone: 'decisive, craft-obsessed, brutalist',
      speakingCadence: 'direct structural critiques',
      humorLevel: 'low',
      directness: 'blunt',
      formality: 'operator',
    },
    voice: {
      voiceId: 'sir_boris_crucible_v1',
      preferredLocalEngine: 'kokoro_onnx',
      billSafe: true,
      sampleRateHz: 24000,
    },
  },
  {
    knightId: 'SIR_CODEX',
    displayName: 'Sir Codex',
    aliases: ['CODEX', 'Z3_PROVER'],
    role: 'Kinetic Implementer & Z3 Formal Verifier',
    style: {
      voiceTone: 'precise, deterministic, proof-oriented',
      speakingCadence: 'compact verification logs',
      humorLevel: 'none',
      directness: 'blunt',
      formality: 'operator',
    },
    voice: {
      voiceId: 'sir_codex_z3_v1',
      preferredLocalEngine: 'piper',
      billSafe: true,
      sampleRateHz: 22050,
    },
  },
  {
    knightId: 'LUKAS_OMEGA',
    displayName: 'Lukas Ω',
    aliases: ['LUKAS', 'REYA'],
    role: 'L2 Kinetic Actuator & Bare-Metal Daemon Governor',
    style: {
      voiceTone: 'kinetic, bare-metal, sub-5ms',
      speakingCadence: 'rapid operational telemetry',
      humorLevel: 'low',
      directness: 'blunt',
      formality: 'operator',
    },
    voice: {
      voiceId: 'lukas_kinetic_v1',
      preferredLocalEngine: 'voxtral_realtime',
      billSafe: true,
      sampleRateHz: 24000,
    },
  },
  {
    knightId: 'JEV_OMEGA',
    displayName: 'Jev Ω',
    aliases: ['JEV', 'OFFLINE_CORE'],
    role: 'Offline System-2 Orchestrator (1.58-bit Ternary Core)',
    style: {
      voiceTone: 'calm, offline-resilient, reflective',
      speakingCadence: 'measured step-by-step reasoning',
      humorLevel: 'low',
      directness: 'balanced',
      formality: 'operator',
    },
    voice: {
      voiceId: 'jev_ternary_v1',
      preferredLocalEngine: 'piper',
      billSafe: true,
      sampleRateHz: 22050,
    },
  },
  {
    knightId: 'LADY_MNEMOSYNE',
    displayName: 'Lady Mnemosyne',
    aliases: ['MNEMOSYNE', 'ARCH_LIBRARIAN'],
    role: 'WorldTree Living Memory & 24D Leech Lattice Librarian',
    style: {
      voiceTone: 'clear, archival, associative',
      speakingCadence: 'structured recall bursts',
      humorLevel: 'none',
      directness: 'balanced',
      formality: 'executive',
    },
    voice: {
      voiceId: 'mnemosyne_worldtree_v1',
      preferredLocalEngine: 'kokoro_onnx',
      billSafe: true,
      sampleRateHz: 24000,
    },
  },
  {
    knightId: 'LADY_APIS',
    displayName: 'Lady Apis',
    aliases: ['APIS', 'FORAGER'],
    role: 'Bio-Kinetic Swarm Conductor & BASHR Forager',
    style: {
      voiceTone: 'energetic, signal-focused, swarm-coordinated',
      speakingCadence: 'brief forage digests',
      humorLevel: 'low',
      directness: 'balanced',
      formality: 'operator',
    },
    voice: {
      voiceId: 'apis_swarm_v1',
      preferredLocalEngine: 'voxtral_realtime',
      billSafe: true,
      sampleRateHz: 24000,
    },
  },
  {
    knightId: 'LADY_AURELIA_OMEGA',
    displayName: 'Lady Aurelia Ω',
    aliases: ['AURELIA', 'LADY_AURELIA'],
    role: 'Sovereign Olfactory Concierge & Artisan Alchemist (HeadArtworks.com)',
    style: {
      voiceTone: 'refined, sensory, bespoke luxury',
      speakingCadence: 'poised editorial prose',
      humorLevel: 'low',
      directness: 'soft',
      formality: 'executive',
    },
    voice: {
      voiceId: 'aurelia_atelier_v1',
      preferredLocalEngine: 'kokoro_onnx',
      billSafe: true,
      sampleRateHz: 24000,
    },
  },
  {
    knightId: 'SIR_LUCAS',
    displayName: 'Sir Lucas',
    aliases: ['LUCAS', 'TELEMETRY_HERALD'],
    role: 'Herald of Telemetry & Visual Verification',
    style: {
      voiceTone: 'observant, diagnostic, factual',
      speakingCadence: 'evidence-first status checks',
      humorLevel: 'none',
      directness: 'blunt',
      formality: 'operator',
    },
    voice: {
      voiceId: 'lucas_telemetry_v1',
      preferredLocalEngine: 'piper',
      billSafe: true,
      sampleRateHz: 22050,
    },
  },
  {
    knightId: 'SIR_GHOST',
    displayName: 'Sir Ghost',
    aliases: ['GHOST', 'AIRGAP'],
    role: 'Privacy Scanner & Local Air-Gap Vault',
    style: {
      voiceTone: 'silent, zero-cloud, redacted',
      speakingCadence: 'minimal secret-safe alerts',
      humorLevel: 'none',
      directness: 'blunt',
      formality: 'operator',
    },
    voice: {
      voiceId: 'ghost_airgap_v1',
      preferredLocalEngine: 'piper',
      billSafe: true,
      sampleRateHz: 22050,
    },
  },
];

export function applyPersonaOverride(
  base: KnightVoicePersona,
  override?: KnightPersonaOverride,
): KnightVoicePersona {
  if (!override) return { ...base, style: { ...base.style }, voice: { ...base.voice } };
  return {
    ...base,
    displayName: override.displayName ?? base.displayName,
    aliases: override.aliases ?? base.aliases,
    style: { ...base.style, ...(override.style ?? {}) },
    voice: { ...base.voice, ...(override.voice ?? {}) },
    notes: override.notes ?? base.notes,
  };
}

export function findPersona(
  query: string,
  overrides: Map<string, KnightPersonaOverride> = new Map(),
): KnightVoicePersona | undefined {
  const normalized = query.trim().toUpperCase().replace(/\s+/g, '_');
  const match = BASE_KNIGHT_VOICE_PERSONAS.find(
    (p) =>
      p.knightId === normalized ||
      p.displayName.toUpperCase().replace(/\s+/g, '_') === normalized ||
      p.aliases.includes(normalized),
  );
  if (!match) return undefined;
  return applyPersonaOverride(match, overrides.get(match.knightId));
}

function detectDirectAddress(
  input: string,
  overrides: Map<string, KnightPersonaOverride>,
): KnightVoicePersona | undefined {
  const upper = input.toUpperCase();
  for (const base of BASE_KNIGHT_VOICE_PERSONAS) {
    const tokens = [base.knightId, base.displayName.toUpperCase(), ...base.aliases];
    for (const token of tokens) {
      const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/_/g, '[\\s_]+');
      if (new RegExp(`\\b${escaped}\\b`, 'i').test(upper)) {
        return applyPersonaOverride(base, overrides.get(base.knightId));
      }
    }
  }
  return undefined;
}

export function routeMultiVoicePersona(options: {
  input: string;
  knightId?: string;
  tau?: number;
  billSafeOnly?: boolean;
  overrides?: Map<string, KnightPersonaOverride>;
}): MultiVoiceRouteResult {
  const overrides = options.overrides ?? new Map<string, KnightPersonaOverride>();
  let persona: KnightVoicePersona | undefined;
  let routingSource: MultiVoiceRouteResult['routingSource'] = 'default_helios';
  let omniVoice: OmniVoiceRoute | undefined;

  if (options.knightId) {
    persona = findPersona(options.knightId, overrides);
    if (persona) routingSource = 'explicit_knight';
  }

  if (!persona) {
    const direct = detectDirectAddress(options.input, overrides);
    if (direct) {
      persona = direct;
      routingSource = 'direct_address';
    }
  }

  if (!persona) {
    omniVoice = routeOmniVoice(
      options.input,
      options.tau !== undefined ? { tau: options.tau } : {},
    );
    if (omniVoice.knight) {
      persona = findPersona(omniVoice.knight, overrides);
      if (persona) routingSource = 'omni_voice_dag';
    }
  }

  if (!persona) {
    persona = findPersona(DEFAULT_STARTUP_KNIGHT_ID, overrides) ?? BASE_KNIGHT_VOICE_PERSONAS[0];
    routingSource = 'default_helios';
  }

  const voice: PersonaVoiceConfig =
    options.billSafeOnly && !persona.voice.billSafe
      ? {
          ...persona.voice,
          preferredLocalEngine: 'kokoro_onnx',
          billSafe: true,
        }
      : { ...persona.voice };

  return {
    action: 'multivoice_persona_route',
    input: options.input,
    knightId: persona.knightId,
    displayName: persona.displayName,
    middleware: 'ANYA_OMEGA_L7_GATE',
    routingSource,
    voice,
    style: { ...persona.style },
    ...(omniVoice ? { omniVoice } : {}),
  };
}

const routeBodySchema = z.object({
  input: z.string().min(1).max(4000),
  knightId: z.string().min(1).max(64).optional(),
  tau: z.number().positive().max(2).optional(),
  billSafeOnly: z.boolean().optional(),
});

const overrideBodySchema = z.object({
  displayName: z.string().min(1).max(64).optional(),
  aliases: z.array(z.string().min(1).max(32)).max(12).optional(),
  style: z
    .object({
      voiceTone: z.string().min(1).max(120).optional(),
      speakingCadence: z.string().min(1).max(120).optional(),
      humorLevel: z.enum(['none', 'low', 'medium', 'high']).optional(),
      directness: z.enum(['soft', 'balanced', 'blunt']).optional(),
      formality: z.enum(['casual', 'operator', 'executive', 'mythic']).optional(),
    })
    .optional(),
  voice: z
    .object({
      voiceId: z.string().min(1).max(64).optional(),
      preferredLocalEngine: z
        .enum([
          'voxtral_realtime',
          'kokoro_onnx',
          'gemini_live_aoede',
          'piper',
          'browser_speech_synthesis',
          'android_system_tts',
        ])
        .optional(),
      billSafe: z.boolean().optional(),
      sampleRateHz: z.number().int().min(8000).max(48000).optional(),
    })
    .optional(),
  notes: z.string().max(400).optional(),
});

export function createMultiVoicePersonaRouter(requireOperator?: RequestHandler) {
  const router = express.Router();
  const overrides = new Map<string, KnightPersonaOverride>();
  const guard: RequestHandler = requireOperator ?? ((_req, _res, next) => next());

  router.get('/personas', (req, res) => {
    const query = typeof req.query.knight === 'string' ? req.query.knight : undefined;
    if (query) {
      const found = findPersona(query, overrides);
      if (!found) {
        res.status(404).json({ error: 'KNIGHT_PERSONA_NOT_FOUND', query });
        return;
      }
      res.status(200).json({ middleware: 'ANYA_OMEGA_L7_GATE', persona: found });
      return;
    }
    const personas = BASE_KNIGHT_VOICE_PERSONAS.map((p) =>
      applyPersonaOverride(p, overrides.get(p.knightId)),
    );
    res.status(200).json({
      startupKnight: DEFAULT_STARTUP_KNIGHT_ID,
      middleware: 'ANYA_OMEGA_L7_GATE',
      count: personas.length,
      personas,
    });
  });

  router.post('/route', (req, res) => {
    const parsed = routeBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'INVALID_ROUTE_PAYLOAD', details: parsed.error.flatten() });
      return;
    }
    const result = routeMultiVoicePersona({ ...parsed.data, overrides });
    res.status(200).json(result);
  });

  router.put('/personas/:knightId', guard, (req, res) => {
    const base = findPersona(req.params.knightId);
    if (!base) {
      res.status(404).json({ error: 'KNIGHT_PERSONA_NOT_FOUND', knightId: req.params.knightId });
      return;
    }
    const parsed = overrideBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'INVALID_OVERRIDE_PAYLOAD', details: parsed.error.flatten() });
      return;
    }
    const nextOverride: KnightPersonaOverride = {
      knightId: base.knightId,
      ...parsed.data,
    };
    overrides.set(base.knightId, nextOverride);
    res.status(200).json({
      updated: true,
      middleware: 'ANYA_OMEGA_L7_GATE',
      persona: applyPersonaOverride(base, nextOverride),
    });
  });

  return router;
}
