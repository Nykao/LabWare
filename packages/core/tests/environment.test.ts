import { describe, expect, it } from 'vitest';
import { detectKicadEnvironment } from '../src/index.js';

describe('Phase 0 · Real KiCad Environment Detection', () => {
  it('returns honest uninstalled status when pointed at a non-existent kicad-cli path', async () => {
    const info = await detectKicadEnvironment('/nonexistent/path/to/kicad-cli');
    expect(info.installed).toBe(false);
    expect(info.cliPath).toBeNull();
    expect(info.version).toBeNull();
    expect(info.symbolLibraryCount).toBe(0);
    expect(info.error).toBeTruthy();
  });

  it('auto-detects the real local KiCad environment without fabricating data', async () => {
    const info = await detectKicadEnvironment();
    if (info.installed) {
      expect(info.cliPath).toBeTruthy();
      expect(info.version).toMatch(/^\d+\.\d+/);
      expect(info.symbolsDir).toBeTruthy();
      expect(info.symbolLibraryCount).toBeGreaterThan(50);
      expect(info.error).toBeNull();
    } else {
      expect(info.cliPath).toBeNull();
      expect(info.version).toBeNull();
      expect(info.symbolLibraryCount).toBe(0);
      expect(info.error).toBeTruthy();
    }
  });
});
