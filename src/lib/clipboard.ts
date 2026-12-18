export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below for restricted iframe / non-HTTPS clipboard contexts
    }
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.left = '-9999px';
    document.body.appendChild(textarea);
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    const copied = document.execCommand('copy');
    document.body.removeChild(textarea);
    return copied;
  } catch {
    return false;
  }
}

export const DEFAULT_VERCEL_APP_ORIGIN = (
  (import.meta.env.VITE_PUBLIC_APP_URL as string | undefined)?.trim() ||
  'https://ap-match-control-keoa.vercel.app'
).replace(/\/+$/, '');

export function getRecommendedShareOrigin(): {
  origin: string;
  currentOrigin: string;
  isPrivateDevPreview: boolean;
  publicPreviewOrigin: string | null;
} {
  if (typeof window === 'undefined') {
    return {
      origin: DEFAULT_VERCEL_APP_ORIGIN,
      currentOrigin: DEFAULT_VERCEL_APP_ORIGIN,
      isPrivateDevPreview: false,
      publicPreviewOrigin: DEFAULT_VERCEL_APP_ORIGIN,
    };
  }
  const { hostname, origin: currentOrigin } = window.location;
  const vercelHostname = (() => {
    try {
      return new URL(DEFAULT_VERCEL_APP_ORIGIN).hostname;
    } catch {
      return 'ap-match-control-keoa.vercel.app';
    }
  })();
  const isPreviewOrLocal =
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname.endsWith('.run.app') ||
    hostname.endsWith('.googleusercontent.com') ||
    hostname.endsWith('.usercontent.goog') ||
    hostname.endsWith('.web.app') ||
    hostname.endsWith('.firebaseapp.com');
  const isPrivateDevPreview =
    isPreviewOrLocal || (hostname !== vercelHostname && !hostname.endsWith('.vercel.app'));
  return {
    origin: isPreviewOrLocal ? DEFAULT_VERCEL_APP_ORIGIN : currentOrigin,
    currentOrigin,
    isPrivateDevPreview,
    publicPreviewOrigin: DEFAULT_VERCEL_APP_ORIGIN,
  };
}

export async function sha256Hex(value: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}
