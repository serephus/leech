/**
 * Asset handling for problem descriptions: images linked from the raw HTML
 * are downloaded and their URLs rewritten to local relative paths in the
 * rendered markdown/typst output, so repositories stay self-contained.
 */

const IMG_SRC_RE = /<img\b[^>]*\bsrc=["']([^"']+)["']/gi;

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  apos: "'",
  gt: ">",
  lt: "<",
  nbsp: "\u00a0",
  quot: '"',
};

/**
 * Decodes the HTML character references that can appear in an attribute value
 * (notably `&amp;` in query strings). Numeric references are supported too;
 * unknown entities are left untouched.
 */
export function decodeHtmlEntities(value: string): string {
  return value.replace(
    /&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]+);/gi,
    (match, entity: string) => {
      if (entity[0] === "#") {
        const hex = entity[1]?.toLowerCase() === "x";
        const code = Number.parseInt(
          hex ? entity.slice(2) : entity.slice(1),
          hex ? 16 : 10
        );
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : match;
      }
      const name = entity.toLowerCase();
      return Object.hasOwn(NAMED_ENTITIES, name) ? NAMED_ENTITIES[name]! : match;
    }
  );
}

/**
 * Extracts absolute http(s) image src URLs from problem-description HTML.
 * Attribute values are HTML-decoded, so `&amp;` in query strings downloads
 * correctly.
 */
export function extractAssetUrls(html: string): string[] {
  const urls: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = IMG_SRC_RE.exec(html)) !== null) {
    const url = decodeHtmlEntities(match[1]!);
    if (/^https?:\/\//i.test(url) && !urls.includes(url)) {
      urls.push(url);
    }
  }
  return urls;
}

/** Derives a filesystem-safe filename from an asset URL's last path segment. */
export function assetFilename(url: string): string {
  const path = url.split(/[?#]/)[0]!;
  let last = path.split("/").pop() ?? "";
  try {
    last = decodeURIComponent(last);
  } catch {
    /* keep the raw segment on malformed escapes */
  }
  const cleaned = last.replace(/[^a-zA-Z0-9._-]+/g, "-");
  // "." and ".." are directory references, not filenames; committing them
  // would either fail or escape the per-problem image directory.
  return cleaned === "" || /^\.+$/.test(cleaned) ? "asset" : cleaned;
}

/**
 * Rewrites asset URLs in HTML to local paths. Simple per-URL string
 * replacement — safe because the map keys are exact attribute values.
 * Longer URLs are replaced first so a URL that is a prefix of another (e.g.
 * `a.png` and `a.png?x=1`) cannot partially rewrite the longer one. The
 * HTML-escaped form (`&amp;` for `&`) is rewritten as well, since the source
 * HTML still carries it.
 */
export function rewriteAssetUrls(
  html: string,
  map: ReadonlyMap<string, string>
): string {
  let out = html;
  const entries = [...map].sort(([a], [b]) => b.length - a.length);
  for (const [url, path] of entries) {
    for (const variant of new Set([url, url.replace(/&/g, "&amp;")])) {
      out = out.split(variant).join(path);
    }
  }
  return out;
}

/**
 * Builds an asset's repo-relative storage path, omitting empty segments so an
 * empty prefix/destination (files at the repo root) never produces a leading
 * slash.
 */
export function assetStoragePath(
  prefix: string,
  slug: string,
  filename: string
): string {
  return [prefix, "images", slug, filename]
    .filter((part) => part !== "")
    .join("/");
}

/**
 * Resolves how a downloaded asset is referenced in output files. References
 * are repo-root-absolute (`/...`):
 * - `assets` empty (`""`): the full storage path, e.g. storage
 *   `solutions/images/<slug>/<file>` → `/solutions/images/<slug>/<file>`.
 * - `assets` set (e.g. `"static"`): the value is the storage root and is
 *   stripped, e.g. `static/images/<slug>/<file>` → `/images/<slug>/<file>`.
 * If the storage path does not start with the value, the whole path is used.
 */
export function assetReference(assets: string, storagePath: string): string {
  const prefix = assets ? `${assets}/` : "";
  const relative = storagePath.startsWith(prefix)
    ? storagePath.slice(prefix.length)
    : storagePath;
  return `/${relative}`;
}

/** Default per-asset download timeout; a hung CDN should not stall the sync. */
const ASSET_TIMEOUT_MS = 30000;

/** Upper bound for one downloaded asset; prevents unbounded memory use. */
export const MAX_ASSET_BYTES = 20 * 1024 * 1024;

/** Downloads an asset into a Buffer; throws on a non-OK or oversized response. */
export async function downloadAsset(
  url: string,
  timeoutMs = ASSET_TIMEOUT_MS
): Promise<Buffer> {
  const signal =
    timeoutMs > 0 ? AbortSignal.timeout(timeoutMs) : undefined;
  const res = await fetch(url, signal ? { signal } : undefined);
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} ${res.statusText}`);
  }
  const declared = Number(res.headers?.get?.("content-length") ?? "");
  if (Number.isFinite(declared) && declared > MAX_ASSET_BYTES) {
    throw new Error(`asset too large (${declared} bytes)`);
  }
  const body = Buffer.from(await res.arrayBuffer());
  if (body.length > MAX_ASSET_BYTES) {
    throw new Error(`asset too large (${body.length} bytes)`);
  }
  return body;
}
