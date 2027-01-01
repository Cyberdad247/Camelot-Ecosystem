// SPDX-License-Identifier: MIT
// Curated awesome-blood picks (read-only catalog from the interface gateway).

import { useCallback, useEffect, useState } from 'react';
import { fetchBloodCatalog } from '../lib/browserPreview';
import type { InterfaceBloodCatalog } from '../lib/interfaceContract';

export interface BloodCatalogPanelProps {
  baseUrl: string | null;
}

export function BloodCatalogPanel({ baseUrl }: BloodCatalogPanelProps) {
  const [catalog, setCatalog] = useState<InterfaceBloodCatalog | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!baseUrl) {
      setCatalog(null);
      return;
    }
    const data = await fetchBloodCatalog(baseUrl);
    if (data) {
      setCatalog(data);
      setError(null);
    } else {
      setError('Catalog not available. Run node scripts/sync-awesome-blood.mjs on the gateway.');
    }
  }, [baseUrl]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <article className="card" id="interface-blood-catalog">
      <span className="eyebrow">BLOOD ECOSYSTEM CATALOG (AWESOME BLOOD · CC0 LIST)</span>
      <div className="card-header">
        <h3>Curated Blood Picks</h3>
        {catalog && (
          <span className="pill pill-gold">
            {catalog.totals.parsedEntries} entries · {catalog.totals.categories} categories
          </span>
        )}
      </div>
      <p className="muted">
        Read-only metadata from <code>ExtraBinoss/awesome-blood</code>. Linked projects are not
        installed or endorsed. Each project keeps its own license. Review before use.
      </p>
      {error && <p className="muted">{error}</p>}
      {catalog && (
        <>
          <p className="muted">
            Showing {catalog.picks.length} picks relevant to browser capture, MCP, redaction,
            Markdown, and TOON. Generated {catalog.generatedAt}.
          </p>
          <ul className="node-list">
            {catalog.picks.map((pick) => (
              <li key={pick.url}>
                <a href={pick.url} target="_blank" rel="noopener noreferrer nofollow">
                  {pick.name}
                </a>
                {pick.author ? <span className="muted"> by @{pick.author}</span> : null}
                {pick.loc !== null ? <span className="muted"> · {pick.loc} LOC</span> : null}
                <span className="muted"> — {pick.description}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </article>
  );
}
