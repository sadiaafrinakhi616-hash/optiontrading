import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canonicalizeEmail,
  filterAdminTraders,
  maskDocumentNumber,
  validateKycPayload,
  validateLoginInput,
  validateSignupInput,
  type AdminTraderSummary,
} from './auth';

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const TINY_PDF_DATA_URL = 'data:application/pdf;base64,JVBERi0xLjQKJeLjz9MK';

test('validateSignupInput enforces name, email, password length, and match', () => {
  assert.equal(
    validateSignupInput({
      fullName: 'Sadia Afrin',
      email: 'sadia@example.com',
      password: 'Password123',
      confirmPassword: 'Password123',
    }).valid,
    true
  );

  assert.equal(
    validateSignupInput({
      fullName: 'S',
      email: 'sadia@example.com',
      password: 'Password123',
      confirmPassword: 'Password123',
    }).valid,
    false
  );

  assert.equal(
    validateSignupInput({
      fullName: 'Sadia Afrin',
      email: 'bad-email',
      password: 'Password123',
      confirmPassword: 'Password123',
    }).valid,
    false
  );

  assert.equal(
    validateSignupInput({
      fullName: 'Sadia Afrin',
      email: 'sadia@example.com',
      password: 'Password123',
      confirmPassword: 'DifferentPassword',
    }).valid,
    false
  );
});

test('validateLoginInput validates email and password presence', () => {
  assert.equal(validateLoginInput({ email: 'user@test.com', password: 'secret' }).valid, true);
  assert.equal(validateLoginInput({ email: 'invalid', password: 'secret' }).valid, false);
  assert.equal(validateLoginInput({ email: 'user@test.com', password: '' }).valid, false);
});

test('maskDocumentNumber masks prefix and leaves last 4 digits visible', () => {
  assert.equal(maskDocumentNumber('NID12345678'), '•••••••5678');
  assert.equal(maskDocumentNumber('1234'), '••••');
});

test('validateKycPayload validates ID document metadata and front/back base64 image uploads', () => {
  const valid = validateKycPayload({
    documentType: 'national_id',
    documentNumber: 'NID99887766',
    issuingCountry: 'Bangladesh',
    frontPhotoDataUrl: TINY_PNG_DATA_URL,
    backPhotoDataUrl: TINY_PNG_DATA_URL,
  });
  assert.equal(valid.valid, true);

  const missingFront = validateKycPayload({
    documentType: 'passport',
    documentNumber: 'P1234567',
    issuingCountry: 'United States',
    frontPhotoDataUrl: '',
    backPhotoDataUrl: TINY_PNG_DATA_URL,
  });
  assert.equal(missingFront.valid, false);

  const pdfAsFrontPhoto = validateKycPayload({
    documentType: 'national_id',
    documentNumber: 'NID99887766',
    issuingCountry: 'Bangladesh',
    frontPhotoDataUrl: TINY_PDF_DATA_URL,
    backPhotoDataUrl: TINY_PNG_DATA_URL,
  });
  assert.equal(pdfAsFrontPhoto.valid, false);
});

test('canonicalizeEmail prevents duplicate Gmail registrations across casing, dots, and aliases', () => {
  assert.equal(canonicalizeEmail('Sadia.Afrin@Gmail.com'), 'sadiaafrin@gmail.com');
  assert.equal(canonicalizeEmail('sadiaafrin+trading@googlemail.com'), 'sadiaafrin@gmail.com');
  assert.equal(canonicalizeEmail('user.name@outlook.com'), 'user.name@outlook.com');
});

test('filterAdminTraders filters registered accounts cleanly by query', () => {
  const sample: AdminTraderSummary[] = [
    {
      id: 'usr-1',
      fullName: 'Sadia Afrin',
      email: 'sadia@gmail.com',
      country: 'Bangladesh',
      phone: '+8801711000000',
      dateOfBirth: '1999-01-01',
      createdAt: 2000,
      activeMode: 'LIVE',
      demoBalance: 10000,
      liveBalance: 500,
      totalTradesCount: 4,
      liveTradesCount: 2,
      kycStatus: 'PENDING_REVIEW',
      kycSubmission: null,
    },
    {
      id: 'usr-2',
      fullName: 'Demo Trader',
      email: 'demo@optiontrading.app',
      country: 'United States',
      phone: '',
      dateOfBirth: '',
      createdAt: 1000,
      activeMode: 'DEMO',
      demoBalance: 9800,
      liveBalance: 0,
      totalTradesCount: 1,
      liveTradesCount: 0,
      kycStatus: 'UNVERIFIED',
      kycSubmission: null,
    },
  ];

  assert.equal(filterAdminTraders(sample, '').length, 2);
  assert.equal(filterAdminTraders(sample, 'sadia').length, 1);
  assert.equal(filterAdminTraders(sample, 'Bangladesh')[0]?.id, 'usr-1');
  assert.equal(filterAdminTraders(sample, 'pending_review')[0]?.id, 'usr-1');
  assert.equal(filterAdminTraders(sample, 'nonexistent').length, 0);
});

test('isOwnerAdminEmail grants admin panel access exclusively to shifatfx86@gmail.com', async () => {
  const { OWNER_ADMIN_EMAIL, isOwnerAdminEmail } = await import('./auth');
  assert.equal(OWNER_ADMIN_EMAIL, 'shifatfx86@gmail.com');
  assert.equal(isOwnerAdminEmail('shifatfx86@gmail.com'), true);
  assert.equal(isOwnerAdminEmail('  SHIFAT.FX86+admin@googlemail.com '), true);
  assert.equal(isOwnerAdminEmail('sadiaafrinakhi616@gmail.com'), false);
  assert.equal(isOwnerAdminEmail('trader@gmail.com'), false);
  assert.equal(isOwnerAdminEmail(null), false);
  assert.equal(isOwnerAdminEmail(undefined), false);
  assert.equal(isOwnerAdminEmail(''), false);
});

test('parseDeviceNameFromUserAgent identifies mobile and desktop devices cleanly and strips control chars', async () => {
  const { parseDeviceNameFromUserAgent } = await import('./auth');

  assert.equal(
    parseDeviceNameFromUserAgent(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1'
    ),
    'iPhone (iOS 17) · Safari'
  );

  assert.equal(
    parseDeviceNameFromUserAgent(
      'Mozilla/5.0 (Linux; Android 14; SM-S928B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Mobile Safari/537.36',
      'SM-S928B'
    ),
    'SM-S928B (Android 14) · Chrome'
  );

  assert.equal(
    parseDeviceNameFromUserAgent(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'
    ),
    'Windows PC · Chrome'
  );

  const sanitized = parseDeviceNameFromUserAgent(
    'Mozilla/5.0 (Linux; Android 13) Chrome/120.0',
    'Pixel\n\r<script>"8"'
  );
  assert.equal(sanitized.includes('\n'), false);
  assert.equal(sanitized.includes('\r'), false);
  assert.equal(sanitized.includes('"'), false);
  assert.ok(sanitized.length <= 80);

  assert.equal(parseDeviceNameFromUserAgent(''), 'Unknown Device');
});

test('filterAdminTraders matches deviceName case-insensitively', () => {
  const sample: AdminTraderSummary[] = [
    {
      id: 'usr-dev-1',
      fullName: 'Ariyan Khan',
      email: 'ariyan@gmail.com',
      country: 'Bangladesh',
      phone: '',
      dateOfBirth: '',
      deviceName: 'Android Redmi Note 12 (Chrome)',
      createdAt: 3000,
      activeMode: 'DEMO',
      demoBalance: 10000,
      liveBalance: 0,
      totalTradesCount: 0,
      liveTradesCount: 0,
      kycStatus: 'UNVERIFIED',
      kycSubmission: null,
    },
    {
      id: 'usr-dev-2',
      fullName: 'Nadia Islam',
      email: 'nadia@gmail.com',
      country: 'Bangladesh',
      phone: '',
      dateOfBirth: '',
      deviceName: 'iPhone (Safari)',
      createdAt: 4000,
      activeMode: 'DEMO',
      demoBalance: 10000,
      liveBalance: 0,
      totalTradesCount: 0,
      liveTradesCount: 0,
      kycStatus: 'UNVERIFIED',
      kycSubmission: null,
    },
  ];

  assert.equal(filterAdminTraders(sample, 'redmi note')[0]?.id, 'usr-dev-1');
  assert.equal(filterAdminTraders(sample, 'iphone')[0]?.id, 'usr-dev-2');
});

test('sanitizeIpAddress and extractClientIp normalize proxy IPs and reject unsafe input', async () => {
  const { sanitizeIpAddress, extractClientIp } = await import('./auth');

  assert.equal(sanitizeIpAddress('::ffff:103.145.12.8'), '103.145.12.8');
  assert.equal(sanitizeIpAddress('203.0.113.45:51234'), '203.0.113.45');
  assert.equal(sanitizeIpAddress('::1'), '127.0.0.1');
  assert.equal(sanitizeIpAddress('<script>alert(1)</script>'), '');
  assert.equal(sanitizeIpAddress(''), '');

  assert.equal(
    extractClientIp(
      { 'x-forwarded-for': '103.111.22.33, 10.0.0.1', 'x-real-ip': '192.168.1.2' },
      '127.0.0.1'
    ),
    '192.168.1.2'
  );
  assert.equal(
    extractClientIp(
      { 'x-forwarded-for': '103.111.22.33, 10.0.0.1' },
      '127.0.0.1'
    ),
    '103.111.22.33'
  );
  assert.equal(
    extractClientIp(
      { 'cf-connecting-ip': '182.48.72.10', 'x-forwarded-for': '10.0.0.5' },
      '127.0.0.1'
    ),
    '182.48.72.10'
  );
  assert.equal(extractClientIp({}, '::ffff:103.50.60.70'), '103.50.60.70');
});

test('filterAdminTraders matches ipAddress', () => {
  const sample: AdminTraderSummary[] = [
    {
      id: 'usr-ip-1',
      fullName: 'Kamrul Hasan',
      email: 'kamrul@gmail.com',
      country: 'Bangladesh',
      phone: '',
      dateOfBirth: '',
      deviceName: 'Windows PC · Chrome',
      ipAddress: '103.145.12.8',
      createdAt: 5000,
      activeMode: 'DEMO',
      demoBalance: 10000,
      liveBalance: 0,
      totalTradesCount: 0,
      liveTradesCount: 0,
      kycStatus: 'UNVERIFIED',
      kycSubmission: null,
    },
  ];
  assert.equal(filterAdminTraders(sample, '103.145')[0]?.id, 'usr-ip-1');
});

