import {
  AssistantRequestSchema,
  CreateProjectRequestSchema,
  UpdateNotesRequestSchema,
} from '@labware/core/contracts';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { AnalysisCacheService } from '../src/services/analysisCacheService.js';

describe('M1 · Shared Contracts & Revision AnalysisCacheService', () => {
  it('validates browser-safe shared Zod contracts accurately', () => {
    expect(CreateProjectRequestSchema.safeParse({ name: 'weather-node' }).success).toBe(true);
    expect(CreateProjectRequestSchema.safeParse({ name: '   ' }).success).toBe(false);
    expect(
      AssistantRequestSchema.safeParse({
        schPath: '/tmp/a.kicad_sch',
        prompt: 'Set R1 to 470',
      }).success,
    ).toBe(true);
    expect(
      UpdateNotesRequestSchema.parse({ schPath: '/tmp/a.kicad_sch' }),
    ).toEqual({ schPath: '/tmp/a.kicad_sch', notes: '' });
  });

  it('caches artifacts by SHA-256, deduplicates concurrent requests, and invalidates on disk edit', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'labware-cache-test-'));
    const schPath = path.join(tmpDir, 'demo.kicad_sch');
    try {
      await fs.writeFile(schPath, '(kicad_sch (version 20250114) (rev 1))', 'utf8');

      let callCount = 0;
      const exportNetlist = vi.fn(async () => {
        callCount += 1;
        await new Promise((r) => setTimeout(r, 25));
        return {
          rawSexpr: `(export (rev ${callCount}))`,
          bytes: 24,
          lineCount: 1,
          durationMs: 25,
        };
      });

      const cache = new AnalysisCacheService({
        maxConcurrent: 2,
        runners: {
          exportNetlist: exportNetlist as never,
        },
      });

      // Concurrent burst for identical file should deduplicate to 1 execution
      const [a, b, c] = await Promise.all([
        cache.getNetlist(schPath),
        cache.getNetlist(schPath),
        cache.getNetlist(schPath),
      ]);
      expect(exportNetlist).toHaveBeenCalledTimes(1);
      expect(a.rawSexpr).toBe('(export (rev 1))');
      expect(b.rawSexpr).toBe('(export (rev 1))');
      expect(c.rawSexpr).toBe('(export (rev 1))');

      // Sequential hit for same revision should NOT invoke kicad-cli again
      const d = await cache.getNetlist(schPath);
      expect(d.rawSexpr).toBe('(export (rev 1))');
      expect(exportNetlist).toHaveBeenCalledTimes(1);
      expect(cache.getStats().hits).toBe(1);
      expect(cache.getStats().deduped).toBe(2);

      // Modifying file content changes SHA-256 -> automatic cache miss & fresh run
      await fs.writeFile(schPath, '(kicad_sch (version 20250114) (rev 2))', 'utf8');
      const e = await cache.getNetlist(schPath);
      expect(exportNetlist).toHaveBeenCalledTimes(2);
      expect(e.rawSexpr).toBe('(export (rev 2))');
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
