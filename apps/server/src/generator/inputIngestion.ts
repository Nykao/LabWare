export interface SpecUrlResult {
  url: string;
  title: string;
  excerpt: string;
}

const PRIVATE_HOST_PATTERN =
  /^(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.0\.0\.0|::1|\[::1\]|172\.(1[6-9]|2\d|3[01])\.)/i;

function stripHtmlToText(html: string): { title: string; text: string } {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? titleMatch[1]!.replace(/\s+/g, ' ').trim() : '';

  const cleaned = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/\s+/g, ' ')
    .trim();

  return { title, text: cleaned };
}

const MAX_SPEC_BYTES = 512 * 1024;
const MAX_REDIRECTS = 3;

async function readBoundedText(res: Response, maxBytes: number): Promise<string> {
  if (!res.body) return (await res.text()).slice(0, maxBytes);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let out = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;
      const remaining = maxBytes - total;
      if (remaining <= 0) {
        await reader.cancel().catch(() => {});
        break;
      }
      if (value.byteLength > remaining) {
        out += decoder.decode(value.subarray(0, remaining), { stream: false });
        await reader.cancel().catch(() => {});
        break;
      }
      total += value.byteLength;
      out += decoder.decode(value, { stream: true });
    }
    out += decoder.decode();
    return out;
  } finally {
    reader.releaseLock();
  }
}

/**
 * Safely fetches a public http(s) specification/datasheet web page or raw `.kicad_sch` text
 * with strict SSRF (including redirect re-validation), streaming byte cap (512 KB), and timeout (8 s).
 */
export async function fetchSpecUrlExcerpt(rawUrl: string): Promise<SpecUrlResult> {
  const validatePublicUrl = (u: string): URL => {
    let parsed: URL;
    try {
      parsed = new URL(u.trim());
    } catch {
      throw new Error(`Invalid specification URL: "${u}"`);
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('Only http:// and https:// specification URLs are supported.');
    }
    if (PRIVATE_HOST_PATTERN.test(parsed.hostname)) {
      throw new Error('Local/private network URLs are blocked for security.');
    }
    return parsed;
  };

  let currentUrl = validatePublicUrl(rawUrl);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  try {
    let res: Response | null = null;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      res = await fetch(currentUrl.toString(), {
        signal: controller.signal,
        redirect: 'manual',
        headers: {
          'User-Agent': 'LabWare-IDE/2.5 (+https://github.com/labware)',
          Accept: 'text/html,text/plain,application/json;q=0.9,*/*;q=0.5',
        },
      });
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        if (!loc || hop === MAX_REDIRECTS) {
          throw new Error('Too many redirects while fetching specification URL.');
        }
        currentUrl = validatePublicUrl(new URL(loc, currentUrl).toString());
        continue;
      }
      break;
    }

    if (!res || !res.ok) {
      throw new Error(
        `Failed to fetch URL (HTTP ${res?.status ?? 0} ${res?.statusText ?? 'Unknown'}).`,
      );
    }
    const contentType = res.headers.get('content-type') ?? '';
    const rawText = (await readBoundedText(res, MAX_SPEC_BYTES)).slice(0, 150_000);

    if (contentType.includes('text/html')) {
      const { title, text } = stripHtmlToText(rawText);
      return {
        url: currentUrl.toString(),
        title: title || currentUrl.hostname,
        excerpt: text.slice(0, 6_000),
      };
    }

    return {
      url: currentUrl.toString(),
      title: currentUrl.pathname.split('/').pop() || currentUrl.hostname,
      excerpt: rawText.slice(0, 6_000),
    };
  } finally {
    clearTimeout(timer);
  }
}

export function formatBomPromptSection(bomText?: string): string {
  const clean = (bomText ?? '').trim();
  if (!clean) return '';
  return `\n\nUSER-PROVIDED BOM / PARTS INVENTORY (prioritize these parts; if any part is missing from installed KiCad libraries, select the closest verified KiCad/Maker alternative and explain the substitution clearly in each part's "why" field):\n${clean.slice(0, 4_000)}`;
}
