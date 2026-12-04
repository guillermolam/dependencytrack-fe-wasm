#!/usr/bin/env node
/**
 * Read-only YubiKey FIDO2 readiness check via ykman.
 * Callers: Taskfile.yml task dt:yubikey-ready → node scripts/yubikey-fido-ready.mjs
 * No other script checks ykman FIDO readiness.
 * Reads: ykman stdout. Writes: JSON to stdout only (no secrets, no files).
 * User: "I also have a YubiKey and /cli-anything ykman cli to configure it properly"
 */

import { spawnSync } from 'node:child_process';
import process from 'node:process';

function run(args) {
  const result = spawnSync('ykman', args, { encoding: 'utf8' });
  return {
    status: result.status,
    out: `${result.stdout || ''}${result.stderr || ''}`.trim(),
  };
}

function main() {
  const version = run(['--version']);
  const list = run(['list']);
  const info = run(['info']);
  const fido = run(['fido', 'info']);

  const hasDevice = /YubiKey/i.test(list.out);
  const fido2Usb = /FIDO2\s+Enabled/i.test(info.out);
  const pinConfigured = /PIN:\s+\d+\s+attempt/i.test(fido.out);
  const alwaysUv =
    /Always Require UV:\s+On/i.test(fido.out) ||
    /Always UV:\s+On/i.test(fido.out);
  const credsLeft = (fido.out.match(/Credential storage remaining:\s+(\d+)/i) ||
    [])[1];

  const result = {
    ok: hasDevice && fido2Usb && version.status === 0,
    ykman: version.out.split('\n')[0] || null,
    device: hasDevice ? list.out.split('\n')[0] : null,
    fido2Enabled: fido2Usb,
    pinConfigured,
    alwaysRequireUv: alwaysUv,
    credentialSlotsRemaining: credsLeft ? Number(credsLeft) : null,
    recommendations: [
      !fido2Usb ? 'Enable FIDO2: ykman config usb --enable FIDO2' : null,
      !pinConfigured
        ? 'Set FIDO PIN locally: ykman fido access change-pin'
        : null,
      !alwaysUv
        ? 'After PIN: ykman fido config toggle-always-uv (stronger than password vault for login)'
        : null,
      'Register passkey on IdP, then task dt:oidc-apply with OIDC_ISSUER + OIDC_CLIENT_ID',
      'Ignore accidental OTP pastes in chat; use WebAuthn touch+PIN only',
    ].filter(Boolean),
  };

  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  if (!result.ok) {
    process.exitCode = 1;
  }
}

main();
