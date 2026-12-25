export const ALLOWED_IMAGE_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const CHART_BG_MAX_BYTES = 2 * 1024 * 1024; // 2 MB
export const AVATAR_MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB source file before square compression

const SAFE_IMAGE_DATA_URL_REGEX = /^data:image\/(?:jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/i;

export function isAllowedImageFile(file: File): boolean {
  const mime = (file.type || '').toLowerCase();
  if ((ALLOWED_IMAGE_MIME_TYPES as readonly string[]).includes(mime)) {
    return true;
  }
  return /\.(jpe?g|png|webp)$/i.test(file.name || '');
}

export function isValidImageDataUrl(value: unknown, maxDecodedBytes = CHART_BG_MAX_BYTES): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed || !SAFE_IMAGE_DATA_URL_REGEX.test(trimmed)) return false;
  const commaIdx = trimmed.indexOf(',');
  if (commaIdx < 0) return false;
  const b64 = trimmed.slice(commaIdx + 1);
  if (!b64) return false;
  const padding = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  const approxDecodedBytes = Math.floor((b64.length * 3) / 4) - padding;
  return approxDecodedBytes > 0 && approxDecodedBytes <= maxDecodedBytes;
}

export function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Could not read image file.'));
      }
    };
    reader.onerror = () => reject(new Error('Could not read image file.'));
    reader.readAsDataURL(file);
  });
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Invalid or corrupted image file.'));
    img.src = src;
  });
}

/**
 * Validates a chart background image (JPG/PNG/WebP, max 2 MB) and returns a safe data URL.
 * Preserves the original data URL if valid, normalizing non-matching MIME types through canvas.
 */
export async function processChartBackgroundFile(file: File): Promise<string> {
  if (!isAllowedImageFile(file)) {
    throw new Error('Only JPG, PNG, or WebP images are allowed.');
  }
  if (file.size > CHART_BG_MAX_BYTES) {
    throw new Error('Image must be 2 MB or smaller.');
  }
  const rawDataUrl = await readFileAsDataUrl(file);
  // Decode via Image element to confirm the bytes are a valid renderable image
  const img = await loadImageElement(rawDataUrl);
  if (isValidImageDataUrl(rawDataUrl, CHART_BG_MAX_BYTES + 4096)) {
    return rawDataUrl;
  }
  // Re-encode safely if browser reported generic data URL header
  const maxDim = 1920;
  const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(img.width * scale));
  canvas.height = Math.max(1, Math.round(img.height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Unable to process image in this browser.');
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  const out = canvas.toDataURL('image/jpeg', 0.86);
  if (!isValidImageDataUrl(out, CHART_BG_MAX_BYTES)) {
    throw new Error('Processed image exceeds 2 MB limit.');
  }
  return out;
}

/**
 * Compresses and center-crops a user profile avatar into a crisp 256×256 JPEG data URL (~15–35 KB).
 */
export async function processProfileAvatarFile(file: File): Promise<string> {
  if (!isAllowedImageFile(file)) {
    throw new Error('Only JPG, PNG, or WebP photos are allowed.');
  }
  if (file.size > AVATAR_MAX_UPLOAD_BYTES) {
    throw new Error('Photo must be 5 MB or smaller.');
  }
  const rawDataUrl = await readFileAsDataUrl(file);
  const img = await loadImageElement(rawDataUrl);
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Unable to process photo in this browser.');
  }

  // Center-crop to square
  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  const side = Math.min(srcW, srcH);
  const sx = Math.max(0, (srcW - side) / 2);
  const sy = Math.max(0, (srcH - side) / 2);
  ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);

  let quality = 0.84;
  let dataUrl = canvas.toDataURL('image/jpeg', quality);
  while (dataUrl.length > 160_000 && quality > 0.4) {
    quality -= 0.12;
    dataUrl = canvas.toDataURL('image/jpeg', quality);
  }
  if (!isValidImageDataUrl(dataUrl, 300 * 1024)) {
    throw new Error('Photo could not be compressed safely.');
  }
  return dataUrl;
}
