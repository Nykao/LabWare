import type { PlacedSymbolInfo } from '@labware/core';

export interface ExactValueEditMatch {
  ref: string;
  oldValue: string;
  newValue: string;
}

/**
 * Deterministic 0-LLM parser for unambiguous single-component value updates
 * (e.g. "Set R1 to 470 ohm", "Change C2 to 10uF", "Update R3 value to 10k").
 *
 * Returns `null` whenever the request is multi-part, topology-changing, or ambiguous
 * so it safely falls through to the grounded Gemini pipeline.
 */
export function parseExactSingleValueEdit(
  prompt: string,
  symbols: PlacedSymbolInfo[],
): ExactValueEditMatch | null {
  const trimmed = prompt.trim().replace(/[.!?]+$/, '').trim();
  if (!trimmed || trimmed.length > 90) return null;

  // Reject compound requests, topology edits, or explanations immediately
  if (
    /\b(and|also|plus|add|remove|delete|replace|swap|switch|connect|wire|rewire|fix|why|explain|calculate|move|rotate)\b/i.test(
      trimmed,
    )
  ) {
    return null;
  }

  const patterns: RegExp[] = [
    /^(?:please\s+)?(?:set|change|update|modify)\s+(?:the\s+)?(?:value\s+of\s+)?([A-Za-z]{1,4}\d{1,4})(?:\s+value)?\s+(?:to|=)\s+(.+)$/i,
    /^(?:please\s+)?make\s+([A-Za-z]{1,4}\d{1,4})\s+(?:be\s+)?(.+)$/i,
    /^([A-Za-z]{1,4}\d{1,4})\s*=\s*(.+)$/,
  ];

  let refRaw: string | null = null;
  let valueRaw: string | null = null;

  for (const re of patterns) {
    const m = re.exec(trimmed);
    if (m && m[1] && m[2]) {
      refRaw = m[1].trim().toUpperCase();
      valueRaw = m[2].trim();
      break;
    }
  }
  if (!refRaw || !valueRaw) return null;

  // Normalize common maker unit prose cleanly ("470 ohms" -> "470", "10 k ohm" -> "10k", "10 uF" -> "10uF")
  const normalizedValue = valueRaw
    .replace(/^["']|["']$/g, '')
    .replace(/\s*(?:ohms?|Ω)\s*$/i, '')
    .replace(/^(\d+(?:\.\d+)?)\s+([kKmMuUnNpPµ])(F|H|Ω|R|V|A|Hz)?$/i, (_, n, p, u) => `${n}${p}${u ?? ''}`)
    .trim();

  if (!normalizedValue || normalizedValue.length > 28 || /\s{2,}/.test(normalizedValue)) {
    return null;
  }

  // Must match an exact placed non-power component on this schematic
  const sym = symbols.find((s) => !s.isPower && s.ref.toUpperCase() === refRaw);
  if (!sym) return null;

  return {
    ref: sym.ref,
    oldValue: sym.value,
    newValue: normalizedValue,
  };
}
