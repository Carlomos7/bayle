import { describe, expect, it } from 'vitest';
import allowlist from '../../../../gateway/allowlist.txt?raw';
import contract from '../../../../../../docs/api/openapi.json';

const sources = import.meta.glob<string>(['./**/*.ts', '!./**/*.test.ts', '!./engine.gen.ts'], { query: '?raw', import: 'default', eager: true });

/** The desktop shell refuses any operation missing from allowlist.txt, and only the built app shows it. */
describe('the shell allowlist', () => {
  it('has every engine operation the adapters call', () => {
    const allowed = new Set(allowlist.split(/\r?\n/).map((l) => l.trim()));
    const operations = new Set(Object.values(contract.paths).flatMap((p) => Object.values(p).map((o) => (o as { operationId?: string }).operationId)));
    const used = Object.values(sources).flatMap((text) => [...text.matchAll(/'([a-z0-9_]+)'/g)].map((m) => m[1]!)).filter((id) => operations.has(id));
    expect(used.length).toBeGreaterThan(50);
    expect([...new Set(used)].filter((id) => !allowed.has(id))).toEqual([]);
  });
});
