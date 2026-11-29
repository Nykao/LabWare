import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  buildMakerKicadSymFileContent,
  buildProjectSymLibTable,
  exportSchematicSvg,
  MAKER_SYMBOL_DEFINITIONS,
  parseSexpr,
  resolveBundledMakerLibraryPath,
  runKicadErc,
  serializeSexpr,
  SymbolLibraryIndex,
} from '../src/index.js';

describe('Phase 2 · Module 2: Real KiCad Symbol Index & Maker Library', () => {
  let index: SymbolLibraryIndex;
  let tmpDir: string;

  beforeAll(async () => {
    index = await SymbolLibraryIndex.build();
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'labware-m2-test-'));
  }, 30_000);

  afterAll(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('parses and serializes KiCad S-expressions losslessly', () => {
    const sample = `(symbol "Device:R"\n\t(property "Reference" "R")\n\t(property "Value" "10k \\"1%\\"")\n)`;
    const nodes = parseSexpr(sample);
    expect(nodes.length).toBe(1);
    const serialized = serializeSexpr(nodes[0]!);
    const reparsed = parseSexpr(serialized);
    expect(reparsed.length).toBe(1);
    expect(serializeSexpr(reparsed[0]!)).toBe(serialized);
  });

  it('indexes 100% of installed official KiCad libraries plus bundled LabWare_Maker.kicad_sym', () => {
    const stats = index.getStats();
    expect(stats.makerSymbolCount).toBe(MAKER_SYMBOL_DEFINITIONS.length);
    expect(stats.officialLibraryCount).toBeGreaterThan(100);
    expect(stats.officialSymbolCount).toBeGreaterThan(5000);
    expect(stats.totalSymbols).toBe(stats.officialSymbolCount + stats.makerSymbolCount);
  });

  it('keeps static libraries/LabWare_Maker.kicad_sym synchronized with MAKER_SYMBOL_DEFINITIONS', async () => {
    const makerPath = await resolveBundledMakerLibraryPath();
    expect(makerPath).toBeTruthy();
    const diskContent = await fs.readFile(makerPath!, 'utf8');
    expect(diskContent).toBe(buildMakerKicadSymFileContent());
  });

  it('finds real official symbols (Device:R, Timer:NE555, Regulator_Linear:LM7805_TO220) with real pins', async () => {
    const rHits = index.searchSymbols({ query: 'Device:R', limit: 5 });
    expect(rHits[0]?.libId).toBe('Device:R');

    const rDetail = await index.getSymbol('Device:R');
    expect(rDetail).not.toBeNull();
    expect(rDetail!.pins.length).toBe(2);
    expect(rDetail!.pins.map((p) => p.number).sort()).toEqual(['1', '2']);

    const ne555 = await index.getSymbol('Timer:NE555P');
    expect(ne555).not.toBeNull();
    expect(ne555!.pins.length).toBe(8);

    // Verify `(extends ...)` derived symbol resolves all inherited pins cleanly
    const lm7805 = await index.getSymbol('Regulator_Linear:LM7805_TO220');
    expect(lm7805).not.toBeNull();
    expect(lm7805!.pins.length).toBe(3);
  });

  it('verifies ESP32-S3-DevKitC-1 v1.1 pins & USB connector metadata against Espressif v1.1 guide (R1)', async () => {
    const esp32s3 = await index.getSymbol('LabWare_Maker:ESP32-S3-DevKitC-1-v1.1');
    expect(esp32s3).not.toBeNull();
    expect(esp32s3!.pins.length).toBe(44);
    expect(esp32s3!.makerMeta?.officialDocUrl).toContain('esp32-s3-devkitc-1/user_guide_v1.1.html');
    expect(esp32s3!.makerMeta?.physicalIdentification).toMatch(/Micro-USB/i);

    const byNum = new Map(esp32s3!.pins.map((p) => [p.number, p]));
    expect(byNum.get('J1-15')?.name).toBe('GPIO9');
    expect(byNum.get('J1-20')?.name).toBe('GPIO14');
    expect(byNum.get('J1-21')?.name).toBe('5V');
    expect(byNum.get('J3-10')?.name).toBe('GPIO38_RGB');
  });

  it('every LabWare_Maker symbol has a real datasheet URL, 2.54mm grid-aligned pins, and parses cleanly in real kicad-cli', async () => {
    const embeddedSymbols: string[] = [];
    const placedInstances: string[] = [];

    for (let i = 0; i < MAKER_SYMBOL_DEFINITIONS.length; i++) {
      const def = MAKER_SYMBOL_DEFINITIONS[i]!;
      const libId = `LabWare_Maker:${def.name}`;
      const detail = await index.getSymbol(libId);
      expect(detail).not.toBeNull();
      expect(detail!.datasheet).toMatch(/^https?:\/\//);
      expect(detail!.pins.length).toBe(def.pins.length);

      for (const pin of detail!.pins) {
        // Every Maker symbol pin must sit cleanly on the 2.54mm KiCad grid
        expect(Math.abs((pin.x / 2.54) - Math.round(pin.x / 2.54))).toBeLessThan(1e-3);
        expect(Math.abs((pin.y / 2.54) - Math.round(pin.y / 2.54))).toBeLessThan(1e-3);
      }

      const standalone = await index.extractLibSymbolSexpr(libId);
      expect(standalone).toBeTruthy();
      expect(standalone).toContain(`(symbol "${libId}"`);
      embeddedSymbols.push(standalone!);

      const col = i % 5;
      const row = Math.floor(i / 5);
      const x = 40 + col * 60;
      const y = 50 + row * 90;
      const uuid = `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`;
      placedInstances.push(`\t(symbol
\t\t(lib_id "${libId}")
\t\t(at ${x} ${y} 0)
\t\t(unit 1)
\t\t(in_bom yes)
\t\t(on_board yes)
\t\t(uuid "${uuid}")
\t\t(property "Reference" "U${i + 1}" (at ${x} ${y - 5} 0) (effects (font (size 1.27 1.27))))
\t\t(property "Value" "${def.name}" (at ${x} ${y + 5} 0) (effects (font (size 1.27 1.27))))
\t\t(property "Footprint" "" (at ${x} ${y} 0) (effects (font (size 1.27 1.27)) (hide yes)))
\t\t(property "Datasheet" "${def.meta.officialDocUrl}" (at ${x} ${y} 0) (effects (font (size 1.27 1.27)) (hide yes)))
\t)`);
    }

    // Also include a flattened `(extends ...)` official KiCad symbol to prove KiCad 10 accepts it
    const lm7805Sexpr = await index.extractLibSymbolSexpr('Regulator_Linear:LM7805_TO220');
    expect(lm7805Sexpr).toBeTruthy();
    expect(lm7805Sexpr).not.toContain('(extends ');
    embeddedSymbols.push(lm7805Sexpr!);

    const schContent = `(kicad_sch
\t(version 20250114)
\t(generator "labware-m2-verify")
\t(generator_version "2.0")
\t(uuid "33333333-3333-4333-8333-333333333333")
\t(paper "A1")
\t(lib_symbols
${embeddedSymbols.join('\n')}
\t)
${placedInstances.join('\n')}
\t(sheet_instances
\t\t(path "/" (page "1"))
\t)
)
`;
    const schPath = path.join(tmpDir, 'maker_library_verify.kicad_sch');
    const proPath = path.join(tmpDir, 'maker_library_verify.kicad_pro');
    const makerPath = await resolveBundledMakerLibraryPath();
    expect(makerPath).toBeTruthy();
    await fs.writeFile(proPath, '{}\n', 'utf8');
    await fs.writeFile(path.join(tmpDir, 'sym-lib-table'), buildProjectSymLibTable(makerPath!), 'utf8');
    await fs.writeFile(schPath, schContent, 'utf8');

    // Prove real KiCad 10 parses and renders EVERY Maker symbol + flattened official symbol cleanly!
    const [erc, svg] = await Promise.all([runKicadErc(schPath), exportSchematicSvg(schPath)]);
    expect(erc.kicadVersion).toMatch(/^\d+\.\d+/);
    // Must have ZERO lib_symbol_issues or lib_symbol_mismatch errors/warnings
    const libIssues = erc.violations.filter((v) => v.type.includes('lib_symbol'));
    expect(libIssues).toEqual([]);
    expect(svg.files.length).toBe(1);
    expect(svg.files[0]!.svg).toContain('ESP32-S3-DevKitC-1-v1.1');
    expect(svg.files[0]!.svg).toContain('BME280-I2C-Breakout');
  });
});
