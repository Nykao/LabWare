import { z } from 'zod';

export const AiEffortLevelSchema = z.enum(['minimal', 'low', 'medium', 'high']);
export type AiEffortLevelContract = z.infer<typeof AiEffortLevelSchema>;

export const AgentModeSchema = z.enum(['auto', 'ask']);
export type AgentModeContract = z.infer<typeof AgentModeSchema>;

export const AssistantApiModeSchema = z.enum(['auto', 'review', 'ask']);
export type AssistantApiModeContract = z.infer<typeof AssistantApiModeSchema>;

export const InlineImageAttachmentSchema = z.object({
  mimeType: z.string().min(1),
  dataBase64: z.string().min(1),
  name: z.string().optional(),
});
export type InlineImageAttachmentContract = z.infer<typeof InlineImageAttachmentSchema>;

export const GenerateRequestSchema = z.object({
  prompt: z.string().optional(),
  model: z.string().optional(),
  effort: AiEffortLevelSchema.optional(),
  bomText: z.string().optional(),
  specUrl: z.string().optional(),
  image: InlineImageAttachmentSchema.optional(),
  customRules: z.string().optional(),
  planFirst: z.boolean().optional(),
  architecturePlanId: z.string().optional(),
  approvedArchitecture: z.unknown().optional(),
  userTweaks: z.string().optional(),
});
export type GenerateRequestContract = z.infer<typeof GenerateRequestSchema>;

export const AssistantRequestSchema = z.object({
  schPath: z.string().trim().min(1, 'schPath is required'),
  prompt: z.string().trim().min(1, 'prompt is required'),
  mode: z.string().optional(),
  expectedSha256: z.string().optional(),
  model: z.string().optional(),
  effort: AiEffortLevelSchema.optional(),
  image: InlineImageAttachmentSchema.optional(),
  customRules: z.string().optional(),
});
export type AssistantRequestContract = z.infer<typeof AssistantRequestSchema>;

export const ProposalActionRequestSchema = z.object({
  proposalId: z.string().trim().min(1, 'proposalId is required'),
});
export type ProposalActionRequestContract = z.infer<typeof ProposalActionRequestSchema>;

export const AiDiagnoseRequestSchema = z.object({
  schPath: z.string().optional(),
  runId: z.string().optional(),
  errorMessage: z.string().optional(),
  prompt: z.string().optional(),
  model: z.string().optional(),
});
export type AiDiagnoseRequestContract = z.infer<typeof AiDiagnoseRequestSchema>;

export const ApiKeyUpdateRequestSchema = z.object({
  provider: z.string().optional(),
  apiKey: z.string().optional(),
  clear: z.boolean().optional(),
});
export type ApiKeyUpdateRequestContract = z.infer<typeof ApiKeyUpdateRequestSchema>;

export const TerminalRunRequestSchema = z.object({
  command: z.string().trim().min(1, 'command is required'),
  cwd: z.string().optional(),
});
export type TerminalRunRequestContract = z.infer<typeof TerminalRunRequestSchema>;
