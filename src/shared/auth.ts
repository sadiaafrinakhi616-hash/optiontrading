export type KycStatus = 'UNVERIFIED' | 'PENDING_REVIEW' | 'VERIFIED';
export type IdDocumentType = 'national_id' | 'passport' | 'drivers_license';

export interface KycSubmissionSummary {
  documentType: IdDocumentType;
  maskedDocumentNumber: string;
  issuingCountry: string;
  submittedAt: number;
  hasFrontPhoto: boolean;
  hasBackPhoto: boolean;
  hasDocumentFile?: boolean;
  frontMime: string;
  backMime: string;
  documentMime?: string;
}

export interface UserProfile {
  id: string;
  fullName: string;
  email: string;
  country: string;
  phone: string;
  dateOfBirth: string;
  createdAt: number;
  kycStatus: KycStatus;
  kycSubmission: KycSubmissionSummary | null;
  avatarUrl?: string | null;
}

const SAFE_AVATAR_DATA_URL_REGEX = /^data:image\/(?:jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/i;
export const MAX_AVATAR_DECODED_BYTES = 512 * 1024; // 512 KB hard cap

export function validateAvatarDataUrl(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (!SAFE_AVATAR_DATA_URL_REGEX.test(trimmed)) return undefined;
  const commaIdx = trimmed.indexOf(',');
  if (commaIdx < 0) return undefined;
  const b64 = trimmed.slice(commaIdx + 1);
  if (!b64) return undefined;
  const padding = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  const decodedBytes = Math.floor((b64.length * 3) / 4) - padding;
  if (decodedBytes <= 0 || decodedBytes > MAX_AVATAR_DECODED_BYTES) return undefined;
  return trimmed;
}

export interface AdminTraderSummary {
  id: string;
  fullName: string;
  email: string;
  country: string;
  phone: string;
  dateOfBirth: string;
  deviceName?: string;
  ipAddress?: string;
  createdAt: number;
  activeMode: 'DEMO' | 'LIVE';
  demoBalance: number;
  liveBalance: number;
  totalTradesCount: number;
  liveTradesCount: number;
  kycStatus: KycStatus;
  kycSubmission: KycSubmissionSummary | null;
}

export interface SavedAccountEntry {
  userId: string;
  fullName: string;
  email: string;
  savedAt: number;
}

export const DOCUMENT_TYPE_LABELS: Record<IdDocumentType, string> = {
  national_id: 'National ID Card',
  passport: 'Passport',
  drivers_license: "Driver's License",
};

export const COUNTRIES: readonly string[] = [
  'United States',
  'United Kingdom',
  'Canada',
  'Bangladesh',
  'Singapore',
  'United Arab Emirates',
  'Germany',
  'Switzerland',
  'Japan',
  'Australia',
  'India',
];

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const IMAGE_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const DOCUMENT_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5MB

export function isValidIdDocumentType(value: unknown): value is IdDocumentType {
  return value === 'national_id' || value === 'passport' || value === 'drivers_license';
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function canonicalizeEmail(email: string): string {
  const norm = normalizeEmail(email);
  const atIdx = norm.indexOf('@');
  if (atIdx <= 0) return norm;
  const local = norm.slice(0, atIdx);
  const domain = norm.slice(atIdx + 1);
  if (domain === 'gmail.com' || domain === 'googlemail.com') {
    const plusIdx = local.indexOf('+');
    const withoutAlias = plusIdx >= 0 ? local.slice(0, plusIdx) : local;
    const withoutDots = withoutAlias.replace(/\./g, '');
    return `${withoutDots}@gmail.com`;
  }
  return norm;
}

export const OWNER_ADMIN_EMAIL = 'shifatfx86@gmail.com';

export function isOwnerAdminEmail(email?: string | null): boolean {
  if (typeof email !== 'string' || !email.trim()) return false;
  return canonicalizeEmail(email) === canonicalizeEmail(OWNER_ADMIN_EMAIL);
}

export function isValidEmail(email: string): boolean {
  return EMAIL_REGEX.test(normalizeEmail(email));
}

export function maskDocumentNumber(docNumber: string): string {
  const clean = docNumber.trim();
  if (clean.length <= 4) return '••••';
  return `${'•'.repeat(Math.min(8, clean.length - 4))}${clean.slice(-4)}`;
}

export function validateSignupInput(input: {
  fullName: string;
  email: string;
  password: string;
  confirmPassword: string;
  country?: string;
}): { valid: true } | { valid: false; error: string } {
  if (input.fullName.trim().length < 2) {
    return { valid: false, error: 'Full name must be at least 2 characters.' };
  }
  if (!isValidEmail(input.email)) {
    return { valid: false, error: 'Enter a valid email address.' };
  }
  if (input.password.length < 8) {
    return { valid: false, error: 'Password must be at least 8 characters.' };
  }
  if (input.password !== input.confirmPassword) {
    return { valid: false, error: 'Passwords do not match.' };
  }
  return { valid: true };
}

export function validateLoginInput(input: {
  email: string;
  password: string;
}): { valid: true } | { valid: false; error: string } {
  if (!isValidEmail(input.email)) {
    return { valid: false, error: 'Enter a valid email address.' };
  }
  if (input.password.length === 0) {
    return { valid: false, error: 'Password is required.' };
  }
  return { valid: true };
}

export function parseBase64DataUrl(
  dataUrl: unknown,
  allowPdf = false
): { valid: true; mime: string; buffer: Buffer } | { valid: false; error: string } {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:')) {
    return { valid: false, error: 'Missing or invalid file upload payload.' };
  }
  const match = /^data:([a-zA-Z0-9/+.-]+);base64,([A-Za-z0-9+/=\s]+)$/.exec(dataUrl.trim());
  if (!match) {
    return { valid: false, error: 'Uploaded file must be base64 encoded.' };
  }
  const rawMime = match[1].toLowerCase();
  const mime = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;
  const allowed = allowPdf ? DOCUMENT_MIME_TYPES : IMAGE_MIME_TYPES;
  if (!allowed.has(mime)) {
    return {
      valid: false,
      error: allowPdf
        ? 'Document file must be JPG, PNG, WebP, or PDF.'
        : 'Photo must be a JPG, PNG, or WebP image.',
    };
  }
  const buffer = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
  if (buffer.byteLength === 0 || buffer.byteLength > MAX_UPLOAD_BYTES) {
    return { valid: false, error: 'Each file must be between 1 byte and 5 MB.' };
  }
  return { valid: true, mime, buffer };
}

export function validateKycPayload(input: {
  documentType: unknown;
  documentNumber: unknown;
  issuingCountry: unknown;
  frontPhotoDataUrl: unknown;
  backPhotoDataUrl: unknown;
  documentFileDataUrl?: unknown;
}):
  | {
      valid: true;
      documentType: IdDocumentType;
      documentNumber: string;
      issuingCountry: string;
      front: { mime: string; buffer: Buffer };
      back: { mime: string; buffer: Buffer };
    }
  | { valid: false; error: string } {
  if (!isValidIdDocumentType(input.documentType)) {
    return { valid: false, error: 'Select a valid ID document type.' };
  }
  if (typeof input.documentNumber !== 'string' || input.documentNumber.trim().length < 5) {
    return { valid: false, error: 'Document number must be at least 5 characters.' };
  }
  if (input.documentNumber.trim().length > 40) {
    return { valid: false, error: 'Document number is too long.' };
  }
  if (typeof input.issuingCountry !== 'string' || input.issuingCountry.trim().length < 2) {
    return { valid: false, error: 'Select the issuing country.' };
  }

  const front = parseBase64DataUrl(input.frontPhotoDataUrl, false);
  if (!front.valid) return { valid: false, error: `ID Front Photo: ${front.error}` };

  const back = parseBase64DataUrl(input.backPhotoDataUrl, false);
  if (!back.valid) return { valid: false, error: `ID Back Photo: ${back.error}` };

  return {
    valid: true,
    documentType: input.documentType,
    documentNumber: input.documentNumber.trim(),
    issuingCountry: input.issuingCountry.trim().slice(0, 60),
    front: { mime: front.mime, buffer: front.buffer },
    back: { mime: back.mime, buffer: back.buffer },
  };
}

function sanitizeDeviceToken(raw: string | null | undefined, maxLen = 40): string {
  if (!raw || typeof raw !== 'string') return '';
  return raw
    .replace(/["'<>\\;`]/g, '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export function parseDeviceNameFromUserAgent(
  userAgent?: string | null,
  modelHint?: string | null,
  platformHint?: string | null
): string {
  const ua = typeof userAgent === 'string' ? userAgent : '';
  const model = sanitizeDeviceToken(modelHint, 32);
  const platform = sanitizeDeviceToken(platformHint, 24);
  if (!ua && !model && !platform) return 'Unknown Device';

  let browser = '';
  if (/EdgA?\/|Edge\//i.test(ua)) browser = 'Edge';
  else if (/OPR\/|Opera/i.test(ua)) browser = 'Opera';
  else if (/SamsungBrowser\//i.test(ua)) browser = 'Samsung Browser';
  else if (/CriOS\/|Chrome\//i.test(ua)) browser = 'Chrome';
  else if (/FxiOS\/|Firefox\//i.test(ua)) browser = 'Firefox';
  else if (/Safari\//i.test(ua) && !/Chrome|Chromium/i.test(ua)) browser = 'Safari';

  const withBrowser = (label: string) =>
    sanitizeDeviceToken(browser ? `${label} · ${browser}` : label, 80) || 'Unknown Device';

  if (/iPhone/i.test(ua)) {
    const iosMatch = ua.match(/OS (\d+)[._](\d+)/i);
    const osLabel = iosMatch ? `iPhone (iOS ${iosMatch[1]})` : 'iPhone';
    return withBrowser(osLabel);
  }
  if (/iPad/i.test(ua)) {
    const iosMatch = ua.match(/OS (\d+)[._](\d+)/i);
    const osLabel = iosMatch ? `iPad (iPadOS ${iosMatch[1]})` : 'iPad';
    return withBrowser(osLabel);
  }
  if (/Android/i.test(ua)) {
    const androidVer = ua.match(/Android\s+(\d+(?:\.\d+)?)/i)?.[1];
    let deviceLabel = model;
    if (!deviceLabel) {
      const parenMatch = ua.match(/Android[^;)]*;\s*([^;)]+?)(?:\s+Build\/|[;)])/i);
      const candidate = sanitizeDeviceToken(parenMatch?.[1], 34);
      if (candidate && candidate.toUpperCase() !== 'K' && !/^(Linux|U|Mobile|en-US)$/i.test(candidate)) {
        deviceLabel = candidate;
      }
    }
    const base = deviceLabel
      ? `${deviceLabel} (Android${androidVer ? ` ${androidVer.split('.')[0]}` : ''})`
      : `Android Phone${androidVer ? ` ${androidVer.split('.')[0]}` : ''}`;
    return withBrowser(base);
  }
  if (/Windows NT/i.test(ua) || /Windows/i.test(platform)) {
    const winLabel = /Windows NT 10\.0/i.test(ua)
      ? 'Windows PC'
      : /Windows NT 6\.3/i.test(ua)
        ? 'Windows 8.1 PC'
        : /Windows NT 6\.1/i.test(ua)
          ? 'Windows 7 PC'
          : 'Windows PC';
    return withBrowser(winLabel);
  }
  if (/Macintosh|Mac OS X/i.test(ua) || /macOS/i.test(platform)) {
    return withBrowser('Mac');
  }
  if (/CrOS/i.test(ua)) {
    return withBrowser('Chromebook');
  }
  if (/Linux/i.test(ua) || /Linux/i.test(platform)) {
    return withBrowser('Linux PC');
  }
  if (model) {
    return withBrowser(model);
  }
  return withBrowser(platform || 'Web Browser');
}

export function sanitizeIpAddress(raw?: string | null): string {
  if (typeof raw !== 'string') return '';
  let candidate = raw.trim();
  if (!candidate) return '';
  // Strip IPv6-mapped IPv4 prefix (e.g. ::ffff:203.0.113.10)
  if (candidate.toLowerCase().startsWith('::ffff:')) {
    candidate = candidate.slice(7);
  }
  // Remove port suffix on IPv4 like 203.0.113.10:54321
  if (/^\d{1,3}(?:\.\d{1,3}){3}:\d+$/.test(candidate)) {
    candidate = candidate.split(':')[0] ?? '';
  }
  candidate = candidate.slice(0, 45);
  if (!/^[0-9a-fA-F:.]+$/.test(candidate)) return '';
  // Reject obvious empty/wildcard strings
  if (candidate === '.' || candidate === ':' || candidate === '::') return '';
  if (candidate === '::1') return '127.0.0.1';
  return candidate;
}

export function extractClientIp(
  headers?: Record<string, string | string[] | undefined>,
  fallbackIp?: string | null
): string {
  const readHeader = (name: string): string => {
    if (!headers) return '';
    const val = headers[name] ?? headers[name.toLowerCase()];
    if (Array.isArray(val)) return typeof val[0] === 'string' ? val[0] : '';
    return typeof val === 'string' ? val : '';
  };
  const candidates = [
    readHeader('cf-connecting-ip'),
    readHeader('x-vercel-forwarded-for'),
    readHeader('x-real-ip'),
    readHeader('x-forwarded-for'),
    typeof fallbackIp === 'string' ? fallbackIp : '',
  ];
  for (const raw of candidates) {
    if (!raw) continue;
    const firstHop = raw.split(',')[0]?.trim() ?? '';
    const clean = sanitizeIpAddress(firstHop);
    if (clean) return clean;
  }
  return '';
}

export function filterAdminTraders(
  traders: AdminTraderSummary[],
  searchQuery: string
): AdminTraderSummary[] {
  const q = searchQuery.trim().toLowerCase();
  if (!q) return traders;
  return traders.filter(
    (t) =>
      t.fullName.toLowerCase().includes(q) ||
      t.email.toLowerCase().includes(q) ||
      t.country.toLowerCase().includes(q) ||
      t.phone.toLowerCase().includes(q) ||
      (t.deviceName ?? '').toLowerCase().includes(q) ||
      (t.ipAddress ?? '').toLowerCase().includes(q) ||
      t.kycStatus.toLowerCase().includes(q) ||
      t.id.toLowerCase().includes(q)
  );
}
