import { z } from 'zod';
import { AiEffortLevelSchema } from './agent.contracts.js';

export const CreateProjectRequestSchema = z.object({
  name: z.string().trim().min(1, 'Project name is required'),
  title: z.string().optional(),
});
export type CreateProjectRequestContract = z.infer<typeof CreateProjectRequestSchema>;

export const CloneProjectRequestSchema = z.object({
  repoUrl: z.string().trim().min(1, 'Git repository URL is required'),
  name: z.string().trim().optional(),
  branch: z.string().trim().optional(),
});
export type CloneProjectRequestContract = z.infer<typeof CloneProjectRequestSchema>;

export const OpenProjectRequestSchema = z.object({
  schPath: z.string().trim().min(1, 'schPath is required'),
});
export type OpenProjectRequestContract = z.infer<typeof OpenProjectRequestSchema>;

export const AddSchematicRequestSchema = z.object({
  projectDir: z.string().trim().min(1, 'projectDir is required'),
  name: z.string().trim().min(1, 'name is required'),
  title: z.string().optional(),
});
export type AddSchematicRequestContract = z.infer<typeof AddSchematicRequestSchema>;

export const AddPcbRequestSchema = z.object({
  projectDir: z.string().trim().min(1, 'projectDir is required'),
  name: z.string().trim().min(1, 'name is required'),
});
export type AddPcbRequestContract = z.infer<typeof AddPcbRequestSchema>;

export const UpdateLocksRequestSchema = z.object({
  schPath: z.string().trim().min(1, 'schPath is required'),
  lockedRefs: z.array(z.string()),
});
export type UpdateLocksRequestContract = z.infer<typeof UpdateLocksRequestSchema>;

export const UpdateNotesRequestSchema = z.object({
  schPath: z.string().trim().min(1, 'schPath is required'),
  notes: z.string().default(''),
});
export type UpdateNotesRequestContract = z.infer<typeof UpdateNotesRequestSchema>;

export const RestoreSnapshotRequestSchema = z.object({
  schPath: z.string().trim().min(1, 'schPath is required'),
  snapshotId: z.string().trim().min(1, 'snapshotId is required'),
});
export type RestoreSnapshotRequestContract = z.infer<typeof RestoreSnapshotRequestSchema>;

export const ApplyOpsRequestSchema = z.object({
  schPath: z.string().trim().min(1, 'schPath is required'),
  expectedSha256: z.string().trim().min(1, 'expectedSha256 is required'),
  operations: z.array(z.record(z.string(), z.unknown())).min(1, 'non-empty operations[] is required'),
  summary: z.string().optional(),
});
export type ApplyOpsRequestContract = z.infer<typeof ApplyOpsRequestSchema>;

export const BreadboardGenerateRequestSchema = z.object({
  schPath: z.string().trim().min(1, 'schPath is required'),
  scope: z.enum(['full', 'partial']).optional(),
  sectionId: z.string().optional(),
  targetRefs: z.array(z.string()).optional(),
  userInstruction: z.string().optional(),
  model: z.string().optional(),
  effort: AiEffortLevelSchema.optional(),
});
export type BreadboardGenerateRequestContract = z.infer<typeof BreadboardGenerateRequestSchema>;

export const FirmwareStarterRequestSchema = z.object({
  schPath: z.string().trim().min(1, 'schPath is required'),
  framework: z.enum(['arduino', 'micropython', 'pins-header']).optional(),
});
export type FirmwareStarterRequestContract = z.infer<typeof FirmwareStarterRequestSchema>;

export const PcbGenerateRequestSchema = z.object({
  schPath: z.string().trim().min(1, 'schPath is required'),
  pcbPath: z.string().optional(),
  force: z.boolean().optional(),
});
export type PcbGenerateRequestContract = z.infer<typeof PcbGenerateRequestSchema>;
