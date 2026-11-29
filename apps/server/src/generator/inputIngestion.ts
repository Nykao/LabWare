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

export interface YouTubeVideoRef {
  rawUrl: string;
  canonicalUrl: string;
  videoId: string;
  timestampSec?: number;
  startOffsetSec?: number;
  endOffsetSec?: number;
}

const YOUTUBE_URL_PATTERN =
  /https?:\/\/(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?[^\s)]+|shorts\/[A-Za-z0-9_-]{6,15}[^\s)]*|embed\/[A-Za-z0-9_-]{6,15}[^\s)]*)|youtu\.be\/[A-Za-z0-9_-]{6,15}[^\s)]*)/i;

function parseYouTubeTimestamp(raw: string | null): number | undefined {
  if (!raw) return undefined;
  const s = raw.trim().toLowerCase();
  if (/^\d+s?$/.test(s)) {
    const n = Number.parseInt(s, 10);
    return Number.isFinite(n) && n >= 0 ? n : undefined;
  }
  const hms = s.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/);
  if (hms && (hms[1] || hms[2] || hms[3])) {
    const h = Number.parseInt(hms[1] ?? '0', 10);
    const m = Number.parseInt(hms[2] ?? '0', 10);
    const sec = Number.parseInt(hms[3] ?? '0', 10);
    return h * 3600 + m * 60 + sec;
  }
  return undefined;
}

/**
 * Extracts a public YouTube URL (watch?v=, youtu.be/, shorts/, embed/) and optional
 * timestamp (`t=84s`, `t=1m24s`) so Gemini can natively watch the video via `fileData`.
 * When a timestamp is given, scopes `videoMetadata` to a focused window around that
 * moment (`t - 20s` .. `t + 120s`) for fast, high-precision schematic extraction.
 */
export function extractYouTubeVideoRef(text: string): YouTubeVideoRef | null {
  const match = text.match(YOUTUBE_URL_PATTERN);
  if (!match) return null;
  const rawUrl = match[0].replace(/[.,;!?]+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }

  let videoId = '';
  if (/youtu\.be$/i.test(parsed.hostname)) {
    videoId = parsed.pathname.replace(/^\/+/, '').split('/')[0] ?? '';
  } else if (parsed.pathname.startsWith('/shorts/') || parsed.pathname.startsWith('/embed/')) {
    videoId = parsed.pathname.split('/')[2] ?? '';
  } else {
    videoId = parsed.searchParams.get('v') ?? '';
  }

  videoId = videoId.trim();
  if (!/^[A-Za-z0-9_-]{6,15}$/.test(videoId)) return null;

  const timestampSec = parseYouTubeTimestamp(
    parsed.searchParams.get('t') ?? parsed.searchParams.get('start'),
  );
  const startOffsetSec =
    timestampSec !== undefined ? Math.max(0, timestampSec - 20) : undefined;
  const endOffsetSec = timestampSec !== undefined ? timestampSec + 120 : undefined;

  return {
    rawUrl,
    canonicalUrl: `https://www.youtube.com/watch?v=${videoId}`,
    videoId,
    timestampSec,
    startOffsetSec,
    endOffsetSec,
  };
}

const NON_YOUTUBE_VIDEO_URL_PATTERN =
  /https?:\/\/(?:www\.|m\.)?(?:vimeo\.com\/\S+|tiktok\.com\/\S+|twitch\.tv\/\S+)/i;

const CIRCUIT_DETAIL_HINT_PATTERN =
  /\b(esp32|esp8266|arduino|pico|rp2040|stm32|atmega|ne555|555|lm7805|lm358|lm386|ams1117|tp4056|bme280|ssd1306|oled|hc-?sr04|mosfet|irf|irlz|l298|tb6612|pam8403|si47\d\d|relay|resistor|capacitor|diode|led|transistor|regulator|amplifier|sensor|motor|divider|filter|buck|boost)\b/i;

/**
 * Detects unsupported non-YouTube video platforms (Vimeo, TikTok, Twitch) pasted without a
 * screenshot, BOM, or circuit description. Public YouTube URLs are supported natively via
 * Gemini `fileData` video analysis.
 */
export function detectUnsupportedVideoUrlPrompt(
  prompt: string,
  opts?: { hasImage?: boolean; hasBom?: boolean },
): { url: string; message: string } | null {
  const match = prompt.match(NON_YOUTUBE_VIDEO_URL_PATTERN);
  if (!match) return null;
  if (opts?.hasImage || opts?.hasBom) return null;

  const withoutUrl = prompt.replace(NON_YOUTUBE_VIDEO_URL_PATTERN, ' ').trim();
  const hasCircuitDetail =
    CIRCUIT_DETAIL_HINT_PATTERN.test(withoutUrl) && withoutUrl.length >= 30;
  if (hasCircuitDetail) return null;

  const url = match[0];
  return {
    url,
    message:
      `LabWare supports public YouTube links natively, but cannot watch videos hosted on ${url}.\n\n` +
      `To build this circuit accurately, try one of these:\n` +
      `• Attach a screenshot of the schematic/wiring frame from the video using the image button in the composer.\n` +
      `• Paste the video's parts list / BOM or transcript excerpt.\n` +
      `• Briefly describe the components & connections shown (e.g. "ESP32 + BME280 + SSD1306 OLED on 3.3V").`,
  };
}
