import { describe, expect, it } from 'vitest';
import {
  OP_ENVIRONMENT_ID,
  OP_ENVIRONMENT_NAME,
} from '../../scripts/spin-env.mjs';

describe('spin-env', () => {
  it('targets the FERMYON_CLOUD 1Password Environment UUID', () => {
    expect(OP_ENVIRONMENT_ID).toBe('lhcdahtskuamop2hzp6vo7tfje');
    expect(OP_ENVIRONMENT_NAME).toBe('FERMYON_CLOUD');
  });
});
