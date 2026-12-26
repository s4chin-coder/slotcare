// Responsibility: Provide a pluggable Nodemailer SMTP email sender and safe WAITLIST_OFFERED email content builders.
// Input/Output: SMTP config / offer fields -> { enabled, send } adapter and CRLF-safe, HTML-escaped email payloads.
// Invariant: Never disables TLS verification, never logs credentials/recipients/bodies, and sanitizes errors before persistence.

import crypto from 'node:crypto';
import nodemailer from 'nodemailer';

const EMAIL_PATTERN = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const SECRET_HINT_PATTERN = /\b(auth|pass(?:word)?|secret|token|credential|login|smtp[_-]?pass)\b/i;

export function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function stripCrlf(value) {
  return String(value ?? '').replace(/[\r\n]+/g, ' ').trim();
}

export function sanitizeEmailError(err) {
  const rawCode =
    typeof err?.code === 'string' && /^[A-Z0-9_-]{2,40}$/i.test(err.code)
      ? err.code.toUpperCase()
      : '';
  const rawMessage = err instanceof Error ? err.message : typeof err === 'string' ? err : '';

  if (SECRET_HINT_PATTERN.test(rawMessage) || rawCode === 'EAUTH') {
    return rawCode ? `${rawCode}: SMTP authentication or credential error` : 'SMTP authentication or credential error';
  }

  let cleaned = stripCrlf(rawMessage).replace(EMAIL_PATTERN, '[redacted-email]');
  if (!cleaned) {
    cleaned = 'SMTP send failed';
  }
  const combined = rawCode ? `${rawCode}: ${cleaned}` : cleaned;
  return combined.length > 200 ? combined.slice(0, 200) : combined;
}

function extractSafeDomain(fromAddress) {
  if (typeof fromAddress !== 'string') {
    return 'slotcare.local';
  }
  const match = fromAddress.match(/@([a-z0-9.-]+\.[a-z]{2,})\b/i);
  return match ? match[1].toLowerCase() : 'slotcare.local';
}

function isSafeWaitlistLinkPath(linkPath) {
  if (typeof linkPath !== 'string') {
    return false;
  }
  if (!linkPath.startsWith('/waitlist')) {
    return false;
  }
  if (linkPath.startsWith('//') || /[\r\n\s\\@]/.test(linkPath)) {
    return false;
  }
  return true;
}

function formatInTimeZone(dateValue, timeZone) {
  try {
    return new Intl.DateTimeFormat('en-IN', {
      timeZone: timeZone || 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(new Date(dateValue));
  } catch {
    return new Date(dateValue).toISOString();
  }
}

export function buildDeterministicMessageId(dedupeKey, fromAddress = '') {
  const hash = crypto
    .createHash('sha256')
    .update(String(dedupeKey || 'waitlist-offer'))
    .digest('hex')
    .slice(0, 32);
  const domain = extractSafeDomain(fromAddress);
  return `<waitlist-${hash}@${domain}>`;
}

export function buildWaitlistOfferEmail({
  doctorName,
  speciality,
  dateKey,
  slotStartAt,
  slotEndAt,
  timezone,
  offerExpiresAt,
  frontendBaseUrl = null,
  linkPath = '',
  dedupeKey,
  fromAddress = '',
}) {
  const safeTz = timezone || 'Asia/Kolkata';
  const cleanDoctorName = stripCrlf(doctorName || 'Doctor');
  const cleanSpeciality = stripCrlf(speciality || 'Consultation');
  const cleanDateKey = stripCrlf(dateKey || '');

  const slotStartText = formatInTimeZone(slotStartAt, safeTz);
  const slotEndText = slotEndAt ? formatInTimeZone(slotEndAt, safeTz) : '';
  const slotWindowText = slotEndText
    ? `${slotStartText} – ${slotEndText} (${safeTz})`
    : `${slotStartText} (${safeTz})`;
  const expiryText = `${formatInTimeZone(offerExpiresAt, safeTz)} (${safeTz})`;

  let offerUrl = null;
  if (
    typeof frontendBaseUrl === 'string' &&
    /^https?:\/\//i.test(frontendBaseUrl) &&
    isSafeWaitlistLinkPath(linkPath)
  ) {
    offerUrl = `${frontendBaseUrl.replace(/\/+$/, '')}${linkPath}`;
  }

  const subject = stripCrlf(`Slot available with ${cleanDoctorName} (${cleanDateKey})`);

  const textLines = [
    'Good news — an earlier appointment slot opened up on your slotCare waitlist.',
    '',
    `Doctor: ${cleanDoctorName} (${cleanSpeciality})`,
    `Slot: ${slotWindowText}`,
    `Reserved until: ${expiryText}`,
    '',
    offerUrl
      ? `Sign in to claim and complete payment before the offer expires:\n${offerUrl}`
      : 'Please sign in to slotCare and open Waitlist to claim and complete payment before the offer expires.',
    '',
    'This automated message contains no clinical information or login credentials.',
  ];
  const text = textLines.join('\n');

  const htmlLinkBlock = offerUrl
    ? `<p style="margin:20px 0;"><a href="${escapeHtml(offerUrl)}" style="display:inline-block;background:#1D4ED8;color:#FFFFFF;text-decoration:none;font-weight:600;padding:10px 18px;border-radius:8px;">Sign in &amp; claim slot</a></p>`
    : '<p style="margin:20px 0;color:#334155;">Please sign in to slotCare and open <strong>Waitlist</strong> to claim this slot.</p>';

  const html = [
    '<!doctype html><html><body style="margin:0;padding:24px;background:#F1F5F9;font-family:Arial,sans-serif;color:#0F172A;">',
    '<div style="max-width:520px;margin:0 auto;background:#FFFFFF;border:1px solid #CBD5E1;border-radius:12px;padding:24px;">',
    '<p style="margin:0 0 8px;font-size:12px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:#1D4ED8;">slotCare Waitlist Offer</p>',
    '<h1 style="margin:0 0 12px;font-size:20px;color:#0F172A;">A slot is temporarily reserved for you</h1>',
    '<p style="margin:0 0 16px;font-size:14px;line-height:1.5;color:#334155;">An earlier appointment opened up on your waitlist. Claim it and complete payment before the reservation expires.</p>',
    '<div style="background:#EFF6FF;border:1px solid #BFDBFE;border-radius:8px;padding:14px;font-size:14px;line-height:1.6;color:#0F172A;">',
    `<div><strong>Doctor:</strong> ${escapeHtml(cleanDoctorName)} (${escapeHtml(cleanSpeciality)})</div>`,
    `<div><strong>Slot:</strong> ${escapeHtml(slotWindowText)}</div>`,
    `<div><strong>Reserved until:</strong> ${escapeHtml(expiryText)}</div>`,
    '</div>',
    htmlLinkBlock,
    '<p style="margin:16px 0 0;font-size:12px;color:#475569;">Sign in to your account to claim. For your security, this email never includes a login or claim token.</p>',
    '</div></body></html>',
  ].join('');

  return {
    subject,
    text,
    html,
    messageId: buildDeterministicMessageId(dedupeKey, fromAddress),
  };
}

export function createSmtpEmailSender({ smtp = {}, logger = null } = {}) {
  const host = typeof smtp.host === 'string' ? smtp.host.trim() : '';
  const from = typeof smtp.from === 'string' ? smtp.from.trim() : '';

  if (!host || !from) {
    return {
      enabled: false,
      from: '',
      async send() {
        throw new Error('Email transport is disabled.');
      },
    };
  }

  const transportOptions = {
    host,
    port: Number.isInteger(smtp.port) ? smtp.port : 587,
    secure: Boolean(smtp.secure),
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
    pool: false,
  };

  if (smtp.user && smtp.pass) {
    transportOptions.auth = {
      user: smtp.user,
      pass: smtp.pass,
    };
  }

  const transporter = nodemailer.createTransport(transportOptions);

  const formattedFrom = from.includes('<') ? from : `slotCare <${from}>`;

  return {
    enabled: true,
    from: formattedFrom,
    async send({ to, subject, text, html, messageId }) {
      try {
        const info = await transporter.sendMail({
          from: formattedFrom,
          to,
          subject: stripCrlf(subject),
          text,
          html,
          ...(messageId ? { messageId } : {}),
        });
        return {
          accepted: true,
          messageId: info?.messageId || messageId || null,
        };
      } catch (err) {
        const safeMessage = sanitizeEmailError(err);
        logger?.warn({ error: safeMessage }, 'smtp email send failed');
        const sanitizedErr = new Error(safeMessage);
        if (typeof err?.code === 'string') {
          sanitizedErr.code = err.code;
        }
        throw sanitizedErr;
      }
    },
  };
}
