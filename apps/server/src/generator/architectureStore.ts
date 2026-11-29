import crypto from 'node:crypto';
import type { SystemArchitectureSpec } from './schemas.js';

export interface StagedArchitecturePlan {
  id: string;
  prompt: string;
  architecture: SystemArchitectureSpec;
  subsystemsDetected: string[];
  createdAtMs: number;
}

const PLAN_TTL_MS = 30 * 60 * 1000;

export class ArchitecturePlanStore {
  private readonly plans = new Map<string, StagedArchitecturePlan>();

  create(input: Omit<StagedArchitecturePlan, 'id' | 'createdAtMs'>): StagedArchitecturePlan {
    this.pruneExpired();
    const id = `arch-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    const plan: StagedArchitecturePlan = {
      ...input,
      id,
      createdAtMs: Date.now(),
    };
    this.plans.set(id, plan);
    return plan;
  }

  get(id: string): StagedArchitecturePlan | null {
    this.pruneExpired();
    return this.plans.get(id) ?? null;
  }

  delete(id: string): void {
    this.plans.delete(id);
  }

  private pruneExpired(): void {
    const cutoff = Date.now() - PLAN_TTL_MS;
    for (const [id, plan] of this.plans.entries()) {
      if (plan.createdAtMs < cutoff) this.plans.delete(id);
    }
  }
}
