// SPDX-License-Identifier: MIT
// Tenant Cartridge Manager (Bifrost Board Edition)
// Compatible with lucide-react

import { CheckCircle2, Cpu, Database, Lock, Plus, Server, X, Zap } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import {
  type BifrostTenant,
  fetchTenants,
  provisionTenant,
  rotateTenantKey,
  syncTenantCartridges,
} from '../lib/bifrostClient';

export interface CartridgeDescriptor {
  id: string;
  name: string;
  ramCost: number;
  category: 'Conversion' | 'Sales' | 'Intel' | 'UX' | 'Ops' | 'Visual';
  description: string;
}

export const AVAILABLE_CARTRIDGES: CartridgeDescriptor[] = [
  {
    id: 'crt_01',
    name: 'Midas Lead Capture',
    ramCost: 45,
    category: 'Conversion',
    description: 'Zero-latency client intent conversion funnel',
  },
  {
    id: 'crt_02',
    name: 'B2B ROI Calculator',
    ramCost: 65,
    category: 'Sales',
    description: '2.5D spatial client handoff & interactive pricing',
  },
  {
    id: 'crt_03',
    name: 'SEO Forensic Scout',
    ramCost: 120,
    category: 'Intel',
    description: 'Organic entity audit & backlink graph miner',
  },
  {
    id: 'crt_04',
    name: 'Client Portal Comm',
    ramCost: 85,
    category: 'UX',
    description: 'Real-time WebSocket client briefing feed',
  },
  {
    id: 'crt_05',
    name: 'Agentic Ads Swarm',
    ramCost: 210,
    category: 'Ops',
    description: 'Multi-channel B2B campaign ROI optimizer',
  },
  {
    id: 'crt_06',
    name: 'WebGPU Spatial Hub',
    ramCost: 315,
    category: 'Visual',
    description: 'Holographic 3D workspace turntable',
  },
];

export const MAX_RAM_ENVELOPE = 512; // 512MB Strict Worker / WASM Limit

export function TenantCartridgeManager() {
  const [tenants, setTenants] = useState<BifrostTenant[]>([]);
  const [selectedRealm, setSelectedRealm] = useState<string>('sovereign-root');
  const [liveSynced, setLiveSynced] = useState<boolean>(false);
  const [activeCartridges, setActiveCartridges] = useState<string[]>(['crt_01', 'crt_02']);
  const [evictedNotice, setEvictedNotice] = useState<string | null>(null);
  const [isSwapping, setIsSwapping] = useState<boolean>(false);
  const [showProvision, setShowProvision] = useState<boolean>(false);
  const [newRealm, setNewRealm] = useState<string>('');
  const [newName, setNewName] = useState<string>('');
  const [newTier, setNewTier] = useState<'shared' | 'sovereign'>('shared');

  const handleProvision = async (e: React.FormEvent) => {
    e.preventDefault();
    const realm = newRealm.trim().toLowerCase();
    const name = newName.trim();
    if (!realm || !name) return;
    const created = await provisionTenant({ realm, name, tier: newTier, ramCeilingMb: 512 });
    if (created) {
      setTenants((prev) => [...prev, created]);
      setSelectedRealm(created.realm);
      setActiveCartridges(created.activeCartridges);
      setLiveSynced(true);
      setEvictedNotice(`[TENANT PROVISIONED]: Realm '${created.realm}' (${created.tier}) active with isolated signing key.`);
    } else {
      setEvictedNotice(`[LOCAL MODE]: Unable to reach /v1/tenants — check VITE_OPERATOR_TOKEN.`);
    }
    setNewRealm('');
    setNewName('');
    setShowProvision(false);
  };

  const handleRotateKey = async () => {
    const rotated = await rotateTenantKey(selectedRealm);
    if (rotated) {
      setEvictedNotice(`[KEY ROTATED]: Realm '${rotated.realm}' signing key rotated at ${rotated.rotatedAt} (raw secret air-gapped).`);
    } else {
      setEvictedNotice(`[LOCAL MODE]: Key rotation requires live authenticated Bifrost /v1/tenants.`);
    }
  };

  useEffect(() => {
    let active = true;
    void fetchTenants().then((list) => {
      if (!active || !list || list.length === 0) return;
      setTenants(list);
      setLiveSynced(true);
      const current = list.find((t) => t.realm === selectedRealm) ?? list[0];
      setSelectedRealm(current.realm);
      setActiveCartridges(current.activeCartridges);
    });
    return () => {
      active = false;
    };
  }, []);

  const currentRam = activeCartridges.reduce((acc, id) => {
    const cart = AVAILABLE_CARTRIDGES.find((c) => c.id === id);
    return acc + (cart?.ramCost || 0);
  }, 0);

  const ramPercentage = Math.min(100, Math.round((currentRam / MAX_RAM_ENVELOPE) * 100));

  const applyCartridgeUpdate = async (nextIds: string[]) => {
    setIsSwapping(true);
    setEvictedNotice(null);

    if (liveSynced) {
      const remote = await syncTenantCartridges(selectedRealm, nextIds);
      if (remote) {
        setActiveCartridges(remote.tenant.activeCartridges);
        setTenants((prev) =>
          prev.map((t) => (t.realm === remote.tenant.realm ? remote.tenant : t)),
        );
        setIsSwapping(false);
        if (remote.evicted.length > 0) {
          setEvictedNotice(
            `[BIFROST LRU EVICTION]: Evicted ${remote.evicted.join(', ')} on realm '${selectedRealm}'.`,
          );
        }
        return;
      }
    }

    // Local LRU fallback when Bifrost Control Plane API is offline/unauthenticated.
    let updated = [...nextIds];
    let newRam = updated.reduce((acc, cId) => {
      const c = AVAILABLE_CARTRIDGES.find((item) => item.id === cId);
      return acc + (c?.ramCost || 0);
    }, 0);

    const evictedList: string[] = [];
    while (newRam > MAX_RAM_ENVELOPE && updated.length > 1) {
      const oldestId = updated[0];
      const oldestCart = AVAILABLE_CARTRIDGES.find((c) => c.id === oldestId);
      if (oldestCart) {
        evictedList.push(oldestCart.name);
      }
      updated = updated.slice(1);
      newRam = updated.reduce((acc, cId) => {
        const c = AVAILABLE_CARTRIDGES.find((item) => item.id === cId);
        return acc + (c?.ramCost || 0);
      }, 0);
    }

    setActiveCartridges(updated);
    setIsSwapping(false);

    if (evictedList.length > 0) {
      setEvictedNotice(
        `[LRU EVICTION INTERCEPT]: Evicted ${evictedList.join(', ')} to viking:// persistent block storage. Hardware envelope locked under 512MB.`,
      );
    }
  };

  const handleToggleCartridge = (id: string) => {
    const next = activeCartridges.includes(id)
      ? activeCartridges.filter((cId) => cId !== id)
      : [...activeCartridges, id];
    void applyCartridgeUpdate(next);
  };

  const handleEvictAll = () => {
    void applyCartridgeUpdate([]);
    setEvictedNotice('All non-essential cartridges unmounted. Working set reset to baseline.');
  };

  return (
    <div className="w-full bg-[#050508] p-4 md:p-8 font-sans text-slate-200 border-2 border-camelot-gold/40 shadow-[6px_6px_0px_0px_#D4AF37] rounded-xl">
      <header className="flex flex-col md:flex-row justify-between items-start md:items-center border-b border-[#2A2A35] pb-6 mb-8 gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="inline-block w-2.5 h-2.5 rounded-full bg-camelot-gold animate-pulse" />
            <span className="text-[10px] font-mono text-camelot-cyan tracking-[0.25em] uppercase">
              EXCALIBUR SHELL // MODULAR MULTI-TENANT CARTRIDGE RACK
            </span>
          </div>
          <h1 className="text-2xl md:text-3xl font-black text-white tracking-tight uppercase mt-1">
            Tenant <span className="text-camelot-gold">Cartridge Hypervisor</span>
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Hardware-Bounded Eviction Lifecycle &bull; 512MB WASM Envelope Protection
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {tenants.length > 0 && (
            <select
              aria-label="Select tenant realm"
              value={selectedRealm}
              onChange={(e) => {
                const nextRealm = e.target.value;
                setSelectedRealm(nextRealm);
                const found = tenants.find((t) => t.realm === nextRealm);
                if (found) setActiveCartridges(found.activeCartridges);
              }}
              className="px-2.5 py-1.5 bg-[#0B0B0E] border border-camelot-gold/40 text-camelot-gold font-mono text-xs rounded"
            >
              {tenants.map((t) => (
                <option key={t.realm} value={t.realm}>
                  {t.realm} ({t.tier})
                </option>
              ))}
            </select>
          )}
          <span
            className={`px-2.5 py-1.5 border font-mono text-[10px] uppercase tracking-wider ${
              liveSynced
                ? 'border-emerald-500/40 text-emerald-400 bg-emerald-950/30'
                : 'border-slate-700 text-slate-400 bg-[#0B0B0E]'
            }`}
          >
            {liveSynced ? `LIVE: ${selectedRealm}` : 'LOCAL SIM'}
          </span>
          <button
            type="button"
            onClick={() => setShowProvision((prev) => !prev)}
            className="px-3 py-1.5 bg-[#0B0B0E] hover:bg-camelot-gold/10 border border-camelot-gold/50 text-camelot-gold font-mono text-xs uppercase tracking-wider transition-all"
          >
            + PROVISION TENANT
          </button>
          <button
            type="button"
            onClick={() => void handleRotateKey()}
            className="px-3 py-1.5 bg-[#0B0B0E] hover:bg-emerald-500/10 border border-slate-700 hover:border-emerald-500/50 text-slate-300 font-mono text-xs uppercase tracking-wider transition-all"
          >
            ROTATE KEY
          </button>
          <button
            type="button"
            onClick={handleEvictAll}
            className="px-3 py-1.5 bg-[#0B0B0E] hover:bg-red-500/10 border border-slate-700 hover:border-red-500/50 text-slate-400 hover:text-red-300 font-mono text-xs uppercase tracking-wider transition-all"
          >
            FLUSH WORKER RAM
          </button>
          <span className="px-3 py-1.5 bg-smoke-800 border border-camelot-gold/40 text-camelot-gold font-mono text-xs font-bold uppercase tracking-wider">
            SLOTS: {activeCartridges.length}/{AVAILABLE_CARTRIDGES.length}
          </span>
        </div>
      </header>

      {showProvision && (
        <form
          onSubmit={(e) => void handleProvision(e)}
          className="mb-6 p-4 bg-[#121217] border border-camelot-gold/40 rounded-xl flex flex-wrap items-end gap-3"
        >
          <label className="flex flex-col gap-1 text-[10px] font-mono text-slate-400 uppercase">
            Realm Slug
            <input
              type="text"
              required
              placeholder="headartworks"
              value={newRealm}
              onChange={(e) => setNewRealm(e.target.value)}
              className="px-2.5 py-1.5 bg-[#0B0B0E] border border-slate-700 text-white text-xs rounded"
            />
          </label>
          <label className="flex flex-col gap-1 text-[10px] font-mono text-slate-400 uppercase">
            Tenant Display Name
            <input
              type="text"
              required
              placeholder="Head Artworks"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              className="px-2.5 py-1.5 bg-[#0B0B0E] border border-slate-700 text-white text-xs rounded"
            />
          </label>
          <label className="flex flex-col gap-1 text-[10px] font-mono text-slate-400 uppercase">
            Tier
            <select
              value={newTier}
              onChange={(e) => setNewTier(e.target.value as 'shared' | 'sovereign')}
              className="px-2.5 py-1.5 bg-[#0B0B0E] border border-slate-700 text-white text-xs rounded"
            >
              <option value="shared">Shared (4GB cap)</option>
              <option value="sovereign">Sovereign (8GB cap)</option>
            </select>
          </label>
          <button
            type="submit"
            className="px-3 py-1.5 bg-camelot-gold text-black font-mono text-xs font-bold uppercase rounded"
          >
            Create Realm
          </button>
        </form>
      )}

      {/* Hardware RAM Envelope Gauge Bar */}
      <div className="bg-[#121217] border border-[#2A2A35] rounded-xl p-5 mb-8">
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 mb-3">
          <div className="flex items-center gap-2">
            <Cpu className="w-4 h-4 text-camelot-gold" />
            <span className="text-xs font-mono font-bold uppercase tracking-wider text-white">
              WASM WORKER RAM ENVELOPE:
            </span>
            <span className="text-xs font-mono text-slate-400">
              {currentRam} MB / {MAX_RAM_ENVELOPE} MB ({ramPercentage}%)
            </span>
          </div>

          <div className="text-[10px] font-mono text-slate-400 flex items-center gap-2">
            <span className="inline-block w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
            <span>HYPERVISOR STATUS: SCARCITY PROTOCOL ARMED</span>
          </div>
        </div>

        <div className="w-full h-3 bg-[#0B0B0E] rounded-full overflow-hidden border border-slate-700">
          <div
            className={`h-full transition-all duration-300 ${
              ramPercentage > 85
                ? 'bg-red-500'
                : ramPercentage > 60
                  ? 'bg-amber-400'
                  : 'bg-emerald-400'
            }`}
            style={{ width: `${ramPercentage}%` }}
          />
        </div>

        {evictedNotice && (
          <div className="mt-3 p-3 bg-amber-500/10 border border-amber-500/40 text-amber-300 text-xs font-mono rounded">
            {evictedNotice}
          </div>
        )}
      </div>

      {/* Cartridge Inventory Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {AVAILABLE_CARTRIDGES.map((cart) => {
          const isActive = activeCartridges.includes(cart.id);
          const willExceed = !isActive && currentRam + cart.ramCost > MAX_RAM_ENVELOPE;

          return (
            <div
              key={cart.id}
              className={`p-5 rounded-xl border-2 transition-all flex flex-col justify-between ${
                isActive
                  ? 'border-camelot-gold bg-[#121217] shadow-[4px_4px_0px_0px_#D4AF37]'
                  : 'border-[#2A2A35] bg-[#0B0B0E] hover:border-slate-600'
              }`}
            >
              <div>
                <div className="flex justify-between items-start mb-2">
                  <span className="text-[10px] font-mono font-bold uppercase tracking-widest text-camelot-cyan">
                    {cart.category}
                  </span>
                  <span
                    className={`text-[9px] font-mono font-bold px-2 py-0.5 rounded border ${
                      isActive
                        ? 'border-emerald-500/50 text-emerald-400 bg-emerald-500/10'
                        : 'border-slate-700 text-slate-500 bg-slate-900'
                    }`}
                  >
                    {isActive ? 'MOUNTED' : 'FROZEN'}
                  </span>
                </div>

                <h3 className="text-base font-black text-white uppercase tracking-tight">
                  {cart.name}
                </h3>
                <p className="text-xs text-slate-400 mt-1">{cart.description}</p>
              </div>

              <div className="mt-5 pt-3 border-t border-slate-800 flex justify-between items-center">
                <span className="text-xs font-mono text-slate-400">
                  PAYLOAD: <span className="text-camelot-gold font-bold">{cart.ramCost} MB</span>
                </span>

                <button
                  type="button"
                  onClick={() => handleToggleCartridge(cart.id)}
                  disabled={isSwapping}
                  className={`px-4 py-1.5 text-xs font-mono font-bold uppercase tracking-wider rounded transition-all ${
                    isActive
                      ? 'bg-red-500/20 hover:bg-red-500/30 text-red-300 border border-red-500/40'
                      : 'bg-camelot-gold hover:bg-yellow-400 text-black shadow-[2px_2px_0px_0px_#000000]'
                  }`}
                >
                  {isActive ? 'UNMOUNT' : willExceed ? 'SWAP & MOUNT' : 'MOUNT'}
                </button>
              </div>
            </div>
          );
        })}
      </div>

      <footer className="mt-8 pt-4 border-t border-camelot-gold/10 flex flex-col sm:flex-row justify-between items-center text-[10px] text-slate-500 font-mono gap-2">
        <span className="flex items-center gap-1.5">
          <Database className="w-3.5 h-3.5 text-camelot-gold" />
          Lady Mnemosyne State Freezer Active &bull; Viking WAL2 Block Storage
        </span>
        <span>
          ENVELOPE GOVERNOR:{' '}
          <span className="text-emerald-400 font-bold">512MB WASM LIMIT (STRICT)</span>
        </span>
      </footer>
    </div>
  );
}

export default TenantCartridgeManager;
