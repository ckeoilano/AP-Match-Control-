import { supabase } from './supabase';

const STORAGE_URL_CACHE_KEY = 'rallypoint_storage_url_cache_v1';
const DEFAULT_SIGNED_URL_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days

interface CachedUrlEntry {
  url: string;
  expiresAt: number;
}

const memoryUrlCache = new Map<string, CachedUrlEntry>();

function readStorageUrlCache(): Record<string, CachedUrlEntry> {
  try {
    const raw = localStorage.getItem(STORAGE_URL_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, CachedUrlEntry>) : {};
  } catch {
    return {};
  }
}

function writeStorageUrlCache(cache: Record<string, CachedUrlEntry>): void {
  try {
    const now = Date.now();
    const pruned: Record<string, CachedUrlEntry> = {};
    for (const [k, v] of Object.entries(cache)) {
      if (v && typeof v.url === 'string' && typeof v.expiresAt === 'number' && v.expiresAt > now) {
        pruned[k] = v;
      }
    }
    localStorage.setItem(STORAGE_URL_CACHE_KEY, JSON.stringify(pruned));
  } catch {
    // ignore storage quota errors
  }
}

function cacheKey(bucket: string, path: string): string {
  return `${bucket}:${path}`;
}

export function getCachedStorageUrl(bucket: string, path: string): string | null {
  const key = cacheKey(bucket, path);
  const now = Date.now();

  const mem = memoryUrlCache.get(key);
  if (mem && mem.expiresAt > now + 60_000) {
    return mem.url;
  }

  const persisted = readStorageUrlCache()[key];
  if (persisted && persisted.expiresAt > now + 60_000) {
    memoryUrlCache.set(key, persisted);
    return persisted.url;
  }

  return null;
}

export function setCachedStorageUrl(
  bucket: string,
  path: string,
  url: string,
  ttlSeconds = DEFAULT_SIGNED_URL_TTL_SECONDS
): void {
  const key = cacheKey(bucket, path);
  const entry: CachedUrlEntry = {
    url,
    expiresAt: Date.now() + ttlSeconds * 1000,
  };
  memoryUrlCache.set(key, entry);
  const persisted = readStorageUrlCache();
  persisted[key] = entry;
  writeStorageUrlCache(persisted);
}

/**
 * Resolves a Supabase Storage path with client-side caching.
 * Prefers public bucket URLs (zero extra signing requests & full CDN caching);
 * when private buckets are used, requests a long-TTL signed URL (7 days by default)
 * and caches it across renders and reloads so the same file isn't fetched repeatedly.
 */
export async function resolveStorageAssetUrl(params: {
  bucket: string;
  path: string | null | undefined;
  isPublicBucket?: boolean;
  signedUrlTtlSeconds?: number;
}): Promise<string | null> {
  const rawPath = params.path?.trim();
  if (!rawPath) return null;

  if (
    rawPath.startsWith('http://') ||
    rawPath.startsWith('https://') ||
    rawPath.startsWith('data:') ||
    rawPath.startsWith('blob:') ||
    rawPath.startsWith('/')
  ) {
    return rawPath;
  }

  const cached = getCachedStorageUrl(params.bucket, rawPath);
  if (cached) return cached;

  if (params.isPublicBucket !== false) {
    const { data } = supabase.storage.from(params.bucket).getPublicUrl(rawPath);
    if (data?.publicUrl) {
      setCachedStorageUrl(params.bucket, rawPath, data.publicUrl, 60 * 60 * 24 * 30);
      return data.publicUrl;
    }
  }

  const ttl = params.signedUrlTtlSeconds ?? DEFAULT_SIGNED_URL_TTL_SECONDS;
  const { data, error } = await supabase.storage
    .from(params.bucket)
    .createSignedUrl(rawPath, ttl);

  if (error || !data?.signedUrl) {
    return null;
  }

  // Refresh 10% before actual expiry
  setCachedStorageUrl(params.bucket, rawPath, data.signedUrl, Math.floor(ttl * 0.9));
  return data.signedUrl;
}

let cachedPreferredMime: 'image/avif' | 'image/webp' | 'image/png' | null = null;

export function detectBestImageFormat(): 'image/avif' | 'image/webp' | 'image/png' {
  if (cachedPreferredMime) return cachedPreferredMime;
  if (typeof document === 'undefined') {
    cachedPreferredMime = 'image/webp';
    return cachedPreferredMime;
  }

  try {
    const probe = document.createElement('canvas');
    probe.width = 4;
    probe.height = 4;
    if (probe.toDataURL('image/webp').startsWith('data:image/webp')) {
      cachedPreferredMime = 'image/webp';
      return cachedPreferredMime;
    }
    if (probe.toDataURL('image/avif').startsWith('data:image/avif')) {
      cachedPreferredMime = 'image/avif';
      return cachedPreferredMime;
    }
  } catch {
    // ignore canvas probe errors
  }
  cachedPreferredMime = 'image/png';
  return cachedPreferredMime;
}

/**
 * Downscales and compresses an HTMLCanvasElement to WebP/AVIF to minimize
 * database & storage egress (typically 75-90% smaller than PNG).
 */
export function compressCanvasToModernFormat(
  sourceCanvas: HTMLCanvasElement,
  options?: {
    maxWidth?: number;
    maxHeight?: number;
    quality?: number;
    preferredMime?: 'image/webp' | 'image/avif';
  }
): string {
  const maxWidth = options?.maxWidth ?? 360;
  const maxHeight = options?.maxHeight ?? 140;
  const quality = options?.quality ?? 0.72;

  const srcW = sourceCanvas.width || maxWidth;
  const srcH = sourceCanvas.height || maxHeight;
  const scale = Math.min(1, maxWidth / srcW, maxHeight / srcH);
  const targetW = Math.max(1, Math.round(srcW * scale));
  const targetH = Math.max(1, Math.round(srcH * scale));

  let targetCanvas = sourceCanvas;
  if (targetW !== srcW || targetH !== srcH) {
    const offscreen = document.createElement('canvas');
    offscreen.width = targetW;
    offscreen.height = targetH;
    const ctx = offscreen.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, targetW, targetH);
      ctx.drawImage(sourceCanvas, 0, 0, targetW, targetH);
      targetCanvas = offscreen;
    }
  }

  const mime = options?.preferredMime ?? detectBestImageFormat();
  const candidates: Array<'image/avif' | 'image/webp' | 'image/png'> =
    mime === 'image/avif'
      ? ['image/avif', 'image/webp', 'image/png']
      : ['image/webp', 'image/avif', 'image/png'];

  for (const format of candidates) {
    try {
      const url = targetCanvas.toDataURL(format, quality);
      if (url.startsWith(`data:${format}`)) {
        return url;
      }
    } catch {
      // try next format
    }
  }

  return targetCanvas.toDataURL('image/png');
}

/**
 * Compresses a File/Blob image client-side into WebP/AVIF before upload.
 */
export async function compressImageFile(
  file: Blob,
  options?: {
    maxWidth?: number;
    maxHeight?: number;
    quality?: number;
  }
): Promise<{ blob: Blob; contentType: string; extension: string }> {
  const maxWidth = options?.maxWidth ?? 1280;
  const maxHeight = options?.maxHeight ?? 1280;
  const quality = options?.quality ?? 0.78;

  const bitmapUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to decode image'));
      el.src = bitmapUrl;
    });

    const scale = Math.min(1, maxWidth / (img.naturalWidth || maxWidth), maxHeight / (img.naturalHeight || maxHeight));
    const width = Math.max(1, Math.round((img.naturalWidth || maxWidth) * scale));
    const height = Math.max(1, Math.round((img.naturalHeight || maxHeight) * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return { blob: file, contentType: file.type || 'image/webp', extension: 'webp' };
    }
    ctx.drawImage(img, 0, 0, width, height);

    const mime = detectBestImageFormat();
    const encoded = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), mime, quality)
    );

    if (encoded && encoded.size > 0 && encoded.size < file.size) {
      const ext = mime === 'image/avif' ? 'avif' : mime === 'image/webp' ? 'webp' : 'png';
      return { blob: encoded, contentType: mime, extension: ext };
    }
    return {
      blob: file,
      contentType: file.type || 'application/octet-stream',
      extension: file.type.includes('webp') ? 'webp' : file.type.includes('avif') ? 'avif' : 'jpg',
    };
  } finally {
    URL.revokeObjectURL(bitmapUrl);
  }
}

export async function uploadCompressedMedia(params: {
  bucket: string;
  basePath: string;
  file: Blob;
  maxWidth?: number;
  maxHeight?: number;
  quality?: number;
  isPublicBucket?: boolean;
}): Promise<{ path: string; url: string | null; error: string | null }> {
  const compressed = await compressImageFile(params.file, {
    maxWidth: params.maxWidth,
    maxHeight: params.maxHeight,
    quality: params.quality,
  });

  const cleanBase = params.basePath.replace(/\.[a-zA-Z0-9]+$/, '');
  const storagePath = `${cleanBase}.${compressed.extension}`;

  const { error } = await supabase.storage.from(params.bucket).upload(storagePath, compressed.blob, {
    cacheControl: '31536000',
    contentType: compressed.contentType,
    upsert: true,
  });

  if (error) {
    return { path: storagePath, url: null, error: error.message };
  }

  const url = await resolveStorageAssetUrl({
    bucket: params.bucket,
    path: storagePath,
    isPublicBucket: params.isPublicBucket,
  });

  return { path: storagePath, url, error: null };
}
