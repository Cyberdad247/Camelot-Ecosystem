// SPDX-License-Identifier: MIT

import { describe, expect, it } from 'vitest';
import { createGatedWebMcpTool, registerCamelotWebMcpTools } from './webmcp';

describe('VMAX WebMCP Surface', () => {
  it('registers typed tools when navigator.modelContext is available', () => {
    const registered: string[] = [];
    const result = registerCamelotWebMcpTools(
      [
        {
          name: 'camelot.vpsmax_state',
          description: 'Read live VPSMAX hub state',
          middleware: 'ANYA_OMEGA_L7_GATE',
          readOnly: true,
          execute: async () => ({ ok: true }),
        },
      ],
      {
        modelContext: {
          registerTool: (tool) => {
            registered.push(tool.name);
          },
        },
      },
    );
    expect(result.supported).toBe(true);
    expect(result.registeredCount).toBe(1);
    expect(registered).toEqual(['camelot.vpsmax_state']);
  });

  it('blocks denied and HITL-gated mutating tools before executing', async () => {
    let calls = 0;
    const denied = createGatedWebMcpTool({
      name: 'camelot.command_secret',
      description: 'Test secret block',
      target: 'edge-command-center',
      action: 'notify.send',
      riskClass: 'low',
      execute: async () => {
        calls += 1;
        return { ok: true };
      },
    });
    const deniedResult = await denied.execute({ token: 'abc' });
    expect(deniedResult).toMatchObject({ refused: true, decision: 'DENY', code: 'DENIED_SECRET' });
    expect(calls).toBe(0);

    const high = createGatedWebMcpTool({
      name: 'camelot.command_reboot',
      description: 'Test HITL block',
      target: 'edge-command-center',
      action: 'device.reboot',
      riskClass: 'high',
      execute: async () => {
        calls += 1;
        return { ok: true };
      },
    });
    const hitlResult = await high.execute({});
    expect(hitlResult).toMatchObject({ refused: true, decision: 'HITL', code: 'HITL_REQUIRED' });
    expect(calls).toBe(0);

    const allowedResult = await high.execute({ approvalToken: 'operator-approval-1' });
    expect(allowedResult).toEqual({ ok: true });
    expect(calls).toBe(1);
  });

  it('marks gated read-only tools as readOnly', async () => {
    const tool = createGatedWebMcpTool({
      name: 'camelot.interface_status',
      description: 'Read interface status',
      target: 'cybertronia',
      action: 'health.check',
      riskClass: 'read_only',
      execute: async () => ({ health: 'LIVE' }),
    });
    expect(tool.readOnly).toBe(true);
    await expect(tool.execute({})).resolves.toEqual({ health: 'LIVE' });
  });

  it('degrades gracefully when browser lacks navigator.modelContext', () => {
    const result = registerCamelotWebMcpTools(
      [
        {
          name: 'camelot.route_multivoice',
          description: 'Route intent via Multi-Voice Persona Router',
          middleware: 'ANYA_OMEGA_L7_GATE',
          readOnly: true,
          execute: async () => ({ ok: true }),
        },
      ],
      {},
    );
    expect(result.supported).toBe(false);
    expect(result.registeredCount).toBe(0);
    expect(result.toolNames).toEqual(['camelot.route_multivoice']);
  });
});
