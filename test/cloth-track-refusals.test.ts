import { afterEach } from 'bun:test';
import { rmSync } from 'node:fs';
import { registerSkirtFitRefusals } from './skirt-fit-refusals.ts';
import { made } from './cloth-fixture.ts';

afterEach(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

registerSkirtFitRefusals();
