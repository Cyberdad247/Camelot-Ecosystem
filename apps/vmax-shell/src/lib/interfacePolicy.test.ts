// SPDX-License-Identifier: MIT

import { describe, expect, it } from 'vitest';
import { evaluateInterfaceCommand } from './interfacePolicy';

describe('Anya L7 interface policy', () => {
  it('allows allowlisted read-only actions', () => {
    expect(
      evaluateInterfaceCommand({
        target: 'cybertronia',
        action: 'health.check',
        riskClass: 'read_only',
      }),
    ).toMatchObject({ decision: 'ALLOW', code: 'ALLOWED' });
  });

  it('allows guarded browser capture as read-only', () => {
    expect(
      evaluateInterfaceCommand({
        target: 'cybertronia',
        action: 'browser.capture',
        riskClass: 'read_only',
      }),
    ).toMatchObject({ decision: 'ALLOW', code: 'ALLOWED' });
  });

  it('allows allowlisted low-risk actions', () => {
    expect(
      evaluateInterfaceCommand({
        target: 'cybertronia',
        action: 'cloudbrain.sync',
        riskClass: 'low',
      }),
    ).toMatchObject({ decision: 'ALLOW' });
  });

  it('requires HITL for high and destructive actions without a token', () => {
    expect(
      evaluateInterfaceCommand({
        target: 'cybertronia',
        action: 'service.restart',
        riskClass: 'high',
      }),
    ).toMatchObject({ decision: 'HITL', code: 'HITL_REQUIRED' });
    expect(
      evaluateInterfaceCommand({
        target: 'cybertronia',
        action: 'cache.clear',
        riskClass: 'destructive',
      }),
    ).toMatchObject({ decision: 'HITL', code: 'HITL_REQUIRED' });
  });

  it('allows high-risk action only with an approval token', () => {
    expect(
      evaluateInterfaceCommand({
        target: 'edge-command-center',
        action: 'device.reboot',
        riskClass: 'high',
        approvalToken: 'operator-approval-1',
      }),
    ).toMatchObject({ decision: 'ALLOW' });
  });

  it('denies secret-like payload keys and values', () => {
    expect(
      evaluateInterfaceCommand({
        target: 'cybertronia',
        action: 'health.check',
        riskClass: 'read_only',
        payload: { token: 'abc' },
      }),
    ).toMatchObject({ decision: 'DENY', code: 'DENIED_SECRET' });
    expect(
      evaluateInterfaceCommand({
        target: 'cybertronia',
        action: 'health.check',
        riskClass: 'read_only',
        payload: { note: 'sk-live-1234567890' },
      }),
    ).toMatchObject({ decision: 'DENY', code: 'DENIED_SECRET' });
    expect(
      evaluateInterfaceCommand({
        target: 'cybertronia',
        action: 'health.check',
        riskClass: 'read_only',
        payload: { nested: { apiKey: 'abc' } },
      }),
    ).toMatchObject({ decision: 'DENY', code: 'DENIED_SECRET' });
  });

  it('denies paid-cloud, auto-deploy, auto-merge, and main-write actions', () => {
    for (const action of [
      'paid.cloud.run',
      'auto_deploy',
      'auto-merge',
      'force_push',
      'main_write',
    ]) {
      expect(
        evaluateInterfaceCommand({ target: 'cybertronia', action, riskClass: 'low' }),
      ).toMatchObject({ decision: 'DENY', code: 'DENIED_POLICY' });
    }
  });

  it('denies actions that are not allowlisted', () => {
    expect(
      evaluateInterfaceCommand({
        target: 'edge-command-center',
        action: 'status.read',
        riskClass: 'destructive',
      }),
    ).toMatchObject({ decision: 'DENY', code: 'DENIED_UNKNOWN_ACTION' });
    expect(
      evaluateInterfaceCommand({
        target: 'cybertronia',
        action: 'unknown.action',
        riskClass: 'low',
      }),
    ).toMatchObject({ decision: 'DENY', code: 'DENIED_UNKNOWN_ACTION' });
  });
});
