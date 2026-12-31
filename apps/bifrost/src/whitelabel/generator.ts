// SPDX-License-Identifier: MIT
// Living Camelot-OS VMAX — Decentralized White-Label Enterprise Generator.
// Global Law 3 (<=4096 MB Node / <=8192 MB Server), Global Law 6 (Zero Python),
// Lady Alexandria HMAC Sealing, Multi-Tenant Isolation, & Open-Notebook VFS Integration.

import express, { type RequestHandler } from 'express';
import { z } from 'zod';
import {
  type TenantRecord,
  type TenantRegistry,
  type TenantTier,
  namespaceTopic,
  normalizeRealm,
} from '../tenants';
import {
  WORLDTREE_ROOT_UUID,
  type WorldTreeCloudBrainCascade,
  computeAlexandriaSeal,
} from '../worldtree/index';

export interface WhiteLabelBlueprint {
  id: 'agency-growth' | 'luxury-commerce' | 'sovereign-enterprise';
  name: string;
  description: string;
  tier: TenantTier;
  ramCeilingMb: number;
  cartridges: string[];
  defaultTheme: {
    backgroundHex: string;
    surfaceHex: string;
    primaryHex: string;
    accentHex: string;
    fontDisplay: string;
  };
}

export const WHITE_LABEL_BLUEPRINTS: readonly WhiteLabelBlueprint[] = [
  {
    id: 'agency-growth',
    name: 'VMAX Agency Growth Suite',
    description:
      'Shared multi-tenant agency portal with Lead Capture, ROI Calc, SEO Scout & Client Portal.',
    tier: 'shared',
    ramCeilingMb: 1024,
    cartridges: ['crt_01', 'crt_02', 'crt_03', 'crt_04'],
    defaultTheme: {
      backgroundHex: '#050507',
      surfaceHex: '#0F1016',
      primaryHex: '#D4AF37',
      accentHex: '#00F0FF',
      fontDisplay: 'Space Grotesk',
    },
  },
  {
    id: 'luxury-commerce',
    name: 'VMAX Luxury Sensory Commerce',
    description: 'Sovereign luxury storefront & spatial WebGPU hub with Luxora Gold design tokens.',
    tier: 'sovereign',
    ramCeilingMb: 2048,
    cartridges: ['crt_01', 'crt_04', 'crt_06'],
    defaultTheme: {
      backgroundHex: '#050507',
      surfaceHex: '#111116',
      primaryHex: '#D4AF37',
      accentHex: '#F5E6B3',
      fontDisplay: 'Cinzel',
    },
  },
  {
    id: 'sovereign-enterprise',
    name: 'VMAX Sovereign Decentralized Enterprise',
    description:
      'Full 6-cartridge decentralized enterprise node with Cybertronia + VPS failover & WorldTree VFS.',
    tier: 'sovereign',
    ramCeilingMb: 4096,
    cartridges: ['crt_01', 'crt_02', 'crt_03', 'crt_04', 'crt_05', 'crt_06'],
    defaultTheme: {
      backgroundHex: '#050507',
      surfaceHex: '#0C0D12',
      primaryHex: '#D4AF37',
      accentHex: '#38BDF8',
      fontDisplay: 'Syne',
    },
  },
] as const;

const BLUEPRINT_MAP = new Map<string, WhiteLabelBlueprint>(
  WHITE_LABEL_BLUEPRINTS.map((bp) => [bp.id, bp]),
);

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export const WhiteLabelGenerateSchema = z.object({
  realm: z.string().min(2).max(48),
  brandName: z.string().min(2).max(80),
  domain: z.string().min(3).max(120).optional(),
  blueprintId: z
    .enum(['agency-growth', 'luxury-commerce', 'sovereign-enterprise'])
    .default('sovereign-enterprise'),
  theme: z
    .object({
      backgroundHex: z.string().regex(HEX_COLOR_RE).optional(),
      surfaceHex: z.string().regex(HEX_COLOR_RE).optional(),
      primaryHex: z.string().regex(HEX_COLOR_RE).optional(),
      accentHex: z.string().regex(HEX_COLOR_RE).optional(),
      fontDisplay: z.string().min(2).max(48).optional(),
    })
    .optional(),
  decentralizedNodes: z
    .object({
      primaryUrl: z.string().url().optional(),
      vpsFailoverUrl: z.string().url().optional(),
      offlineEdgeSw: z.boolean().optional(),
    })
    .optional(),
});

export type WhiteLabelGenerateInput = z.infer<typeof WhiteLabelGenerateSchema>;

export interface WhiteLabelEnterpriseBundle {
  realm: string;
  brandName: string;
  domain: string;
  blueprintId: WhiteLabelBlueprint['id'];
  tenant: TenantRecord;
  alexandriaSeal: string;
  createdAt: string;
  decentralizedTopology: {
    primaryUrl: string;
    vpsFailoverUrl: string;
    offlineEdgeSw: boolean;
    wsNamespace: string;
    worldTreeRootUuid: string;
    vfsPath: string;
    ramCeilingMb: number;
  };
  themeTokens: {
    backgroundHex: string;
    surfaceHex: string;
    primaryHex: string;
    accentHex: string;
    fontDisplay: string;
    cssVariables: string;
  };
  pwaManifest: {
    name: string;
    short_name: string;
    start_url: string;
    display: 'standalone';
    background_color: string;
    theme_color: string;
  };
}

const MAX_BUNDLES = 128;

export class WhiteLabelEnterpriseGenerator {
  private readonly bundles = new Map<string, WhiteLabelEnterpriseBundle>();
  private readonly sealKey: string;

  constructor(
    private readonly tenantRegistry: TenantRegistry,
    private readonly worldTreeCascade?: WorldTreeCloudBrainCascade,
    sealSecret?: string,
  ) {
    this.sealKey =
      sealSecret ?? process.env.CAMELOT_ALEXANDRIA_SEAL_KEY ?? 'camelot-vmax-whitelabel-v1';
  }

  listBlueprints(): readonly WhiteLabelBlueprint[] {
    return WHITE_LABEL_BLUEPRINTS;
  }

  listRealms(): WhiteLabelEnterpriseBundle[] {
    return [...this.bundles.values()];
  }

  getRealm(realm: string): WhiteLabelEnterpriseBundle | undefined {
    const clean = normalizeRealm(realm);
    return clean ? this.bundles.get(clean) : undefined;
  }

  async generate(rawInput: WhiteLabelGenerateInput): Promise<WhiteLabelEnterpriseBundle> {
    const parsed = WhiteLabelGenerateSchema.parse(rawInput);
    const cleanRealm = normalizeRealm(parsed.realm);
    if (!cleanRealm) {
      throw new Error('INVALID_REALM: must match ^[a-z0-9][a-z0-9_-]{1,47}$');
    }

    const blueprint = BLUEPRINT_MAP.get(parsed.blueprintId);
    if (!blueprint) {
      throw new Error(`UNKNOWN_BLUEPRINT: ${parsed.blueprintId}`);
    }

    // Provision isolated tenant (or reuse existing if already provisioned)
    const tenant =
      this.tenantRegistry.get(cleanRealm) ??
      this.tenantRegistry.provision({
        realm: cleanRealm,
        name: parsed.brandName,
        tier: blueprint.tier,
        ramCeilingMb: Math.min(blueprint.ramCeilingMb, 4096),
        activeCartridges: [...blueprint.cartridges],
      });

    const theme = {
      backgroundHex: parsed.theme?.backgroundHex ?? blueprint.defaultTheme.backgroundHex,
      surfaceHex: parsed.theme?.surfaceHex ?? blueprint.defaultTheme.surfaceHex,
      primaryHex: parsed.theme?.primaryHex ?? blueprint.defaultTheme.primaryHex,
      accentHex: parsed.theme?.accentHex ?? blueprint.defaultTheme.accentHex,
      fontDisplay: parsed.theme?.fontDisplay ?? blueprint.defaultTheme.fontDisplay,
    };

    const cssVariables = [
      ':root {',
      `  --vmax-bg: ${theme.backgroundHex};`,
      `  --vmax-surface: ${theme.surfaceHex};`,
      `  --vmax-primary: ${theme.primaryHex};`,
      `  --vmax-accent: ${theme.accentHex};`,
      `  --vmax-font-display: '${theme.fontDisplay}', sans-serif;`,
      '}',
    ].join('\n');

    const domain = parsed.domain ?? `${cleanRealm}.camelot-vmax.local`;
    const primaryUrl =
      parsed.decentralizedNodes?.primaryUrl ??
      process.env.VMAX_PRIMARY_URL ??
      'http://100.118.224.52:3001';
    const vpsFailoverUrl =
      parsed.decentralizedNodes?.vpsFailoverUrl ??
      process.env.VMAX_VPS_FAILOVER_URL ??
      'http://100.110.180.18:3001';
    const offlineEdgeSw = parsed.decentralizedNodes?.offlineEdgeSw ?? true;
    const wsNamespace = namespaceTopic(cleanRealm, 'vmax');
    const tenantKnightId = `TENANT_${cleanRealm.toUpperCase().replace(/[^A-Z0-9_]/g, '_')}`.slice(
      0,
      64,
    );
    const vfsPath = `vfs://worldtree/knights/${tenantKnightId.toLowerCase()}/tether.json`;
    const createdAt = new Date().toISOString();

    const alexandriaSeal = computeAlexandriaSeal(
      `${cleanRealm}:${parsed.brandName}:${blueprint.id}:${domain}:${tenant.ramCeilingMb}`,
      this.sealKey,
    );

    // Scaffold isolated Open-Notebook VFS tissue for this white-label enterprise realm
    if (this.worldTreeCascade) {
      await this.worldTreeCascade.ingest({
        knightId: tenantKnightId,
        title: `VMAX_WHITELABEL_GENESIS: ${parsed.brandName}`,
        content: [
          `Realm: ${cleanRealm}`,
          `Domain: ${domain}`,
          `Blueprint: ${blueprint.id} (${blueprint.tier}, ${tenant.ramCeilingMb} MB RAM cap)`,
          `Decentralized Failover: ${primaryUrl} -> ${vpsFailoverUrl} (OfflineEdgeSW=${offlineEdgeSw})`,
          `Alexandria Seal: ${alexandriaSeal}`,
        ].join('\n'),
        artifactType: 'crystal',
        tags: ['vmax_whitelabel', cleanRealm, blueprint.id],
        promoteToCloudBrain: false,
      });
    }

    const bundle: WhiteLabelEnterpriseBundle = {
      realm: cleanRealm,
      brandName: parsed.brandName,
      domain,
      blueprintId: blueprint.id,
      tenant,
      alexandriaSeal,
      createdAt,
      decentralizedTopology: {
        primaryUrl,
        vpsFailoverUrl,
        offlineEdgeSw,
        wsNamespace,
        worldTreeRootUuid: WORLDTREE_ROOT_UUID,
        vfsPath,
        ramCeilingMb: tenant.ramCeilingMb,
      },
      themeTokens: {
        ...theme,
        cssVariables,
      },
      pwaManifest: {
        name: parsed.brandName,
        short_name: parsed.brandName.slice(0, 12),
        start_url: `/?realm=${encodeURIComponent(cleanRealm)}`,
        display: 'standalone',
        background_color: theme.backgroundHex,
        theme_color: theme.primaryHex,
      },
    };

    if (this.bundles.size >= MAX_BUNDLES && !this.bundles.has(cleanRealm)) {
      const oldest = this.bundles.keys().next().value;
      if (oldest !== undefined) this.bundles.delete(oldest);
    }
    this.bundles.set(cleanRealm, bundle);
    return bundle;
  }
}

export interface WhiteLabelRouterOptions {
  requireOperator?: RequestHandler;
  onGenerated?: (bundle: WhiteLabelEnterpriseBundle) => void;
}

export function createWhiteLabelRouter(
  generator: WhiteLabelEnterpriseGenerator,
  options: WhiteLabelRouterOptions = {},
): express.Router {
  const router = express.Router();
  const guard: RequestHandler = options.requireOperator ?? ((_req, _res, next) => next());

  router.get('/blueprints', (_req, res) => {
    res.status(200).json({
      count: generator.listBlueprints().length,
      blueprints: generator.listBlueprints(),
    });
  });

  router.get('/realms', guard, (_req, res) => {
    const realms = generator.listRealms();
    res.status(200).json({ count: realms.length, realms });
  });

  router.get('/realms/:realm', guard, (req, res) => {
    const found = generator.getRealm(req.params.realm);
    if (!found) {
      res.status(404).json({ error: 'WHITELABEL_REALM_NOT_FOUND', realm: req.params.realm });
      return;
    }
    res.status(200).json(found);
  });

  router.post('/generate', guard, async (req, res) => {
    try {
      const bundle = await generator.generate(req.body as WhiteLabelGenerateInput);
      options.onGenerated?.(bundle);
      res.status(201).json(bundle);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'whitelabel generation failed';
      res.status(400).json({ error: 'WHITELABEL_GENERATE_FAILED', message });
    }
  });

  return router;
}
