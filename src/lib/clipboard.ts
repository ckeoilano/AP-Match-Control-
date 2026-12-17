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

export function getRecommendedShareOrigin(): {
  origin: string;
  isPrivateDevPreview: boolean;
  publicPreviewOrigin: string | null;
} {
  if (typeof window === 'undefined') {
    return { origin: '', isPrivateDevPreview: false, publicPreviewOrigin: null };
  }
  const { protocol, hostname, origin } = window.location;
  const isPrivateDevPreview = hostname.startsWith('ais-dev-') && hostname.endsWith('.run.app');
  const publicPreviewOrigin = isPrivateDevPreview
    ? `${protocol}//${hostname.replace(/^ais-dev-/, 'ais-pre-')}`
    : null;
  return {
    origin,
    isPrivateDevPreview,
    publicPreviewOrigin,
  };
}

export async function sha256Hex(value: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}
