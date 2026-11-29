import { SymbolLibraryIndex } from '@labware/core';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { runAssistantPipeline, type AssistantEvent } from '../src/assistant/orchestrator.js';
import { AssistantProposalStore } from '../src/assistant/proposalStore.js';
import { loadServerConfig } from '../src/config.js';
import { GoogleGenAiTransport } from '../src/gemini/client.js';
import { runGenerationPipeline, type GenerationEvent } from '../src/generator/orchestrator.js';

const RUN_LIVE = process.env.LIVE_GEMINI === '1';

describe.skipIf(!RUN_LIVE)('Phases 6–7 · LIVE Gemini End-to-End Smoke Tests', () => {
  it('generates a real 0-ERC voltage divider and answers an Ask-mode math question via live Gemini + real kicad-cli', async () => {
    const config = loadServerConfig();
    expect(config.geminiApiKey).toBeTruthy();

    const transport = new GoogleGenAiTransport(config);
    const symbolIndex = await SymbolLibraryIndex.build({ kicadCliPath: config.kicadCliPath });
    const proposalStore = new AssistantProposalStore();
    const tmpWorkspace = await fs.mkdtemp(path.join(os.tmpdir(), 'labware-live-gemini-'));
    const events: GenerationEvent[] = [];

    try {
      const outcome = await runGenerationPipeline({
        prompt: 'Voltage divider from 12V to 3.3V for an ADC input with a 100nF filter capacitor',
        workspaceDir: tmpWorkspace,
        symbolIndex,
        transport,
        kicadCliPath: config.kicadCliPath,
        onEvent: (ev) => {
          events.push(ev);
        },
      });

      expect(outcome.declined).toBeUndefined();
      expect(outcome.schPath).toBeTruthy();
      expect(outcome.blueprint?.parts.length).toBeGreaterThanOrEqual(2);
      expect(outcome.validation?.errorCount).toBe(0);

      const resultEv = events.find((e) => e.type === 'result');
      expect(resultEv).toBeDefined();

      // Phase 7 live Ask-mode check on the generated schematic
      const asstEvents: AssistantEvent[] = [];
      await runAssistantPipeline({
        schPath: outcome.schPath!,
        prompt: 'Explain this voltage divider circuit and calculate the output voltage from 12V.',
        mode: 'ask',
        symbolIndex,
        transport,
        proposalStore,
        kicadCliPath: config.kicadCliPath,
        onEvent: (ev) => {
          asstEvents.push(ev);
        },
      });
      const answerEv = asstEvents.find((e) => e.type === 'assistant_answer');
      expect(answerEv).toBeDefined();
      if (answerEv && answerEv.type === 'assistant_answer') {
        expect(answerEv.inScope).toBe(true);
        expect(answerEv.reply.length).toBeGreaterThan(20);
      }

      // Phase 7 live Review-mode check: ask Gemini to change R1 to 33k and verify real Before/After SVG diff!
      const reviewEvents: AssistantEvent[] = [];
      await runAssistantPipeline({
        schPath: outcome.schPath!,
        prompt: 'Change R1 to 33k',
        mode: 'review',
        symbolIndex,
        transport,
        proposalStore,
        kicadCliPath: config.kicadCliPath,
        onEvent: (ev) => {
          reviewEvents.push(ev);
        },
      });
      const propEv = reviewEvents.find((e) => e.type === 'assistant_proposal');
      expect(propEv).toBeDefined();
      if (propEv && propEv.type === 'assistant_proposal') {
        expect(propEv.proposal.changes.length).toBeGreaterThanOrEqual(1);
        expect(propEv.proposal.afterErrorCount).toBe(0);
        expect(propEv.proposal.afterSvg.files[0]?.svg).toContain('<svg');
      }
    } finally {
      await fs.rm(tmpWorkspace, { recursive: true, force: true }).catch(() => {});
    }
  }, 120_000);
});
