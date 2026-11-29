import type { CircuitBlueprint, UnifiedValidationReport } from '@labware/core';
import crypto from 'node:crypto';

export interface StagedAssistantProposal {
  id: string;
  createdAt: number;
  schPath: string;
  baseSha256: string;
  summary: string;
  reply: string;
  changes: string[];
  stagedSource: string;
  updatedBlueprint?: CircuitBlueprint | null;
  beforeValidation: UnifiedValidationReport;
  afterValidation: UnifiedValidationReport;
  afterSvg: {
    durationMs: number;
    files: Array<{ name: string; svg: string }>;
  };
}

const PROPOSAL_TTL_MS = 30 * 60 * 1000;
const MAX_PROPOSALS = 50;

export class AssistantProposalStore {
  private readonly items = new Map<string, StagedAssistantProposal>();

  create(
    input: Omit<StagedAssistantProposal, 'id' | 'createdAt'>,
  ): StagedAssistantProposal {
    this.prune();
    const id = `prop-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    const proposal: StagedAssistantProposal = {
      ...input,
      id,
      createdAt: Date.now(),
    };
    this.items.set(id, proposal);
    return proposal;
  }

  get(id: string): StagedAssistantProposal | null {
    this.prune();
    return this.items.get(id) ?? null;
  }

  delete(id: string): boolean {
    return this.items.delete(id);
  }

  private prune(): void {
    const now = Date.now();
    for (const [id, prop] of this.items.entries()) {
      if (now - prop.createdAt > PROPOSAL_TTL_MS) {
        this.items.delete(id);
      }
    }
    while (this.items.size > MAX_PROPOSALS) {
      const oldestKey = this.items.keys().next().value;
      if (!oldestKey) break;
      this.items.delete(oldestKey);
    }
  }
}
