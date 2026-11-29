import { z } from 'zod';

export const KicadSchPathRequestSchema = z.object({
  schPath: z.string().trim().min(1, 'schPath is required'),
});
export type KicadSchPathRequestContract = z.infer<typeof KicadSchPathRequestSchema>;

export const KicadOpenPcbRequestSchema = z
  .object({
    schPath: z.string().optional(),
    pcbPath: z.string().optional(),
  })
  .refine((v) => Boolean(v.schPath?.trim() || v.pcbPath?.trim()), {
    message: 'schPath or pcbPath is required',
  });
export type KicadOpenPcbRequestContract = z.infer<typeof KicadOpenPcbRequestSchema>;

export const ApiErrorResponseSchema = z.object({
  error: z.string(),
  code: z.string().optional(),
});
export type ApiErrorResponseContract = z.infer<typeof ApiErrorResponseSchema>;
