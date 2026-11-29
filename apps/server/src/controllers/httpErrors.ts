import { KicadCliError } from '@labware/core';
import type { Context } from 'hono';
import type { ZodType, ZodTypeDef } from 'zod';

export function mapKicadErrorStatus(err: KicadCliError): 400 | 422 | 503 {
  if (err.code === 'KICAD_NOT_INSTALLED') return 503;
  if (err.code === 'INVALID_SCHEMATIC_PATH') return 400;
  return 422;
}

export async function parseJsonBody<T>(
  c: Context,
  schema: ZodType<T, ZodTypeDef, unknown>,
): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  const raw = await c.req.json().catch(() => ({}));
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return {
      ok: false,
      error: issue?.message || 'Invalid request payload',
    };
  }
  return { ok: true, data: parsed.data };
}
