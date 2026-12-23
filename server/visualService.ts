/**
 * Free Real-World Visual Referent Lookup via Wikipedia & Wikimedia Commons APIs.
 * Strictly restricted to hardcoded wikipedia.org / wikimedia.org hosts to prevent SSRF.
 */

export interface WikimediaVisual {
  image_url: string;
  caption: string;
  source_title: string;
  source_url: string;
}

const ALLOWED_IMAGE_HOSTS = new Set([
  "upload.wikimedia.org",
  "thumb.wikimedia.org",
  "commons.wikimedia.org",
]);

const imageBytesCache = new Map<
  string,
  { buffer: Buffer; contentType: string }
>();
const MAX_IMAGE_CACHE = 60;

export function isAllowedWikimediaUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return (
      parsed.protocol === "https:" && ALLOWED_IMAGE_HOSTS.has(parsed.hostname)
    );
  } catch {
    return false;
  }
}

async function queryWikipediaSummary(
  query: string
): Promise<WikimediaVisual | null> {
  const safeSlug = encodeURIComponent(query.trim().replace(/\s+/g, "_"));
  if (!safeSlug) return null;

  const url = `https://en.wikipedia.org/api/rest_v1/page/summary/${safeSlug}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4000);

  try {
    const res = await fetch(url, {
      headers: {
        "User-Agent": "ContextReadMVP/1.0 (Educational vocabulary grounding)",
        Accept: "application/json",
      },
      signal: controller.signal,
    });
    if (!res.ok) return null;

    const data = (await res.json()) as {
      type?: string;
      title?: string;
      description?: string;
      extract?: string;
      thumbnail?: { source?: string; width?: number; height?: number };
      originalimage?: { source?: string };
      content_urls?: { desktop?: { page?: string } };
    };

    if (data.type === "disambiguation") return null;

    const thumb = data.thumbnail?.source;
    if (!thumb || !isAllowedWikimediaUrl(thumb)) return null;

    // Avoid tiny icons or generic SVG flags/disambig icons
    if (
      thumb.toLowerCase().includes("disambig") ||
      thumb.toLowerCase().includes("question_book") ||
      thumb.toLowerCase().includes("wiktionary")
    ) {
      return null;
    }

    return {
      image_url: thumb,
      caption: data.description || data.title || query,
      source_title: data.title || query,
      source_url:
        data.content_urls?.desktop?.page ||
        `https://en.wikipedia.org/wiki/${safeSlug}`,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

async function queryWikimediaCommons(
  query: string
): Promise<WikimediaVisual | null> {
  const trimmed = query.trim();
  if (!trimmed) return null;

  const url =
    `https://commons.wikimedia.org/w/api.php?action=query&generator=search` +
    `&gsrsearch=${encodeURIComponent(trimmed)}` +
    `&gsrnamespace=6&gsrlimit=4&prop=imageinfo&iiprop=url|mime&iiurlwidth=640&format=json`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4000);

  try {
    const res = await fetch(url, {
      headers: {
        "User-Agent": "ContextReadMVP/1.0 (Educational vocabulary grounding)",
        Accept: "application/json",
      },
      signal: controller.signal,
    });
    if (!res.ok) return null;

    const data = (await res.json()) as {
      query?: {
        pages?: Record<
          string,
          {
            title?: string;
            imageinfo?: Array<{
              thumburl?: string;
              url?: string;
              mime?: string;
              descriptionurl?: string;
            }>;
          }
        >;
      };
    };

    const pages = Object.values(data.query?.pages || {});
    for (const page of pages) {
      const info = page.imageinfo?.[0];
      const candidateUrl = info?.thumburl || info?.url;
      if (!candidateUrl || !isAllowedWikimediaUrl(candidateUrl)) continue;
      if (info?.mime && !info.mime.startsWith("image/")) continue;
      if (
        candidateUrl.toLowerCase().includes("disambig") ||
        candidateUrl.toLowerCase().includes("icon")
      ) {
        continue;
      }
      const cleanTitle = (page.title || trimmed)
        .replace(/^File:/i, "")
        .replace(/\.[^.]+$/, "")
        .replace(/_/g, " ");
      return {
        image_url: candidateUrl,
        caption: cleanTitle,
        source_title: cleanTitle,
        source_url:
          info?.descriptionurl ||
          `https://commons.wikimedia.org/wiki/${encodeURIComponent(page.title || trimmed)}`,
      };
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Fetch a real photograph or scientific illustration from Wikipedia/Wikimedia Commons
 * using an ordered list of search terms (e.g. ["Hydrothermal vent", "hydrothermal"]).
 */
export async function fetchFreeRealWorldPhoto(
  queries: string[]
): Promise<WikimediaVisual | null> {
  const unique = Array.from(
    new Set(queries.map((q) => q.trim()).filter((q) => q.length >= 2))
  ).slice(0, 3);

  for (const q of unique) {
    const found = await queryWikipediaSummary(q);
    if (found) return found;
  }

  // Fallback to Wikimedia Commons search for the top query
  if (unique[0]) {
    return queryWikimediaCommons(unique[0]);
  }
  return null;
}

/**
 * Safely proxy and cache an allowlisted Wikimedia image URL so the browser loads it reliably.
 */
export async function fetchAllowlistedWikimediaImage(
  rawUrl: string
): Promise<{ buffer: Buffer; contentType: string }> {
  if (!isAllowedWikimediaUrl(rawUrl)) {
    throw new Error("Blocked non-Wikimedia image URL.");
  }

  const cached = imageBytesCache.get(rawUrl);
  if (cached) return cached;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6000);
  try {
    const res = await fetch(rawUrl, {
      headers: {
        "User-Agent": "ContextReadMVP/1.0 (Educational vocabulary grounding)",
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`Image fetch failed: HTTP ${res.status}`);
    }
    const contentType = res.headers.get("content-type") || "image/jpeg";
    if (!contentType.startsWith("image/")) {
      throw new Error("Upstream did not return an image.");
    }
    const arr = await res.arrayBuffer();
    if (arr.byteLength > 5 * 1024 * 1024) {
      throw new Error("Image exceeds 5MB limit.");
    }
    const entry = { buffer: Buffer.from(arr), contentType };
    if (imageBytesCache.size >= MAX_IMAGE_CACHE) {
      const oldest = imageBytesCache.keys().next().value;
      if (oldest) imageBytesCache.delete(oldest);
    }
    imageBytesCache.set(rawUrl, entry);
    return entry;
  } finally {
    clearTimeout(timeout);
  }
}
