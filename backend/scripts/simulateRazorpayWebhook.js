// Responsibility: Sign synthetic Razorpay webhook payloads and POST them to the real webhook route during local development.
// Input/Output: CLI flags + RAZORPAY_WEBHOOK_SECRET -> signed HTTP request; prints status and safe JSON response only.
// Invariant: Refuses to execute when NODE_ENV === 'production', has no localhost fallback, and never prints secrets.

import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';

if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to run webhook simulator in production.');
  process.exit(1);
}

export function buildSignedWebhookRequest({
  event = 'payment.captured',
  orderId,
  paymentId,
  amountMinor,
  currency = 'INR',
  eventId,
  webhookSecret,
}) {
  if (typeof webhookSecret !== 'string' || webhookSecret.length === 0) {
    throw new Error('RAZORPAY_WEBHOOK_SECRET is required.');
  }

  const resolvedEventId = eventId || `evt_sim_${crypto.randomUUID().replace(/-/g, '')}`;
  const payload = {
    entity: 'event',
    event,
    payload: {
      payment: {
        entity: {
          id: paymentId,
          order_id: orderId,
          amount: Number(amountMinor),
          currency,
          status: event === 'payment.captured' ? 'captured' : 'failed',
        },
      },
    },
  };

  const rawBody = Buffer.from(JSON.stringify(payload), 'utf8');
  const signature = crypto
    .createHmac('sha256', webhookSecret)
    .update(rawBody)
    .digest('hex');

  return {
    rawBody,
    signature,
    headers: {
      'Content-Type': 'application/json',
      'x-razorpay-signature': signature,
      'x-razorpay-event-id': resolvedEventId,
    },
  };
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token.startsWith('--') && i + 1 < argv.length) {
      args[token.slice(2)] = argv[i + 1];
      i += 1;
    }
  }
  return args;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  (async () => {
    await import('dotenv/config');
    if (process.env.NODE_ENV === 'production') {
      console.error('Refusing to run webhook simulator in production.');
      process.exit(1);
    }

    const args = parseArgs(process.argv.slice(2));
    const url = args.url || process.env.WEBHOOK_URL;
    const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;
    const orderId = args['order-id'];
    const paymentId = args['payment-id'] || `pay_sim_${crypto.randomUUID().slice(0, 12)}`;
    const amountMinor = Number(args.amount);
    const currency = args.currency || 'INR';
    const event = args.event || 'payment.captured';
    const eventId = args['event-id'];

    if (!url || !webhookSecret || !orderId || !Number.isInteger(amountMinor) || amountMinor < 0) {
      console.error(
        'Usage: node scripts/simulateRazorpayWebhook.js --url <webhook-url> --order-id <order_id> --amount <minor_units> [--payment-id <id>] [--currency INR] [--event payment.captured] [--event-id <id>] (requires RAZORPAY_WEBHOOK_SECRET)',
      );
      process.exit(1);
    }

    const { rawBody, headers } = buildSignedWebhookRequest({
      event,
      orderId,
      paymentId,
      amountMinor,
      currency,
      eventId,
      webhookSecret,
    });

    const response = await fetch(url, {
      method: 'POST',
      headers,
      body: rawBody,
    });

    const text = await response.text();
    console.log(JSON.stringify({ status: response.status, response: text }));
  })().catch((err) => {
    console.error('Simulator failed:', err instanceof Error ? err.message : 'Unknown error');
    process.exit(1);
  });
}
