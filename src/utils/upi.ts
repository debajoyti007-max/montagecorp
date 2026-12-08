export function isValidUpiVpa(vpa: string): boolean {
  if (!vpa || typeof vpa !== 'string') return false;
  return /^[a-zA-Z0-9.\-_]{2,256}@[a-zA-Z0-9.\-_]{2,64}$/.test(vpa.trim());
}

function sanitizeUpiField(raw: string, maxLen: number): string {
  return raw
    .replace(/[^a-zA-Z0-9 .\-_]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export interface UpiUriOptions {
  payeeVpa: string;
  payeeName?: string;
  amountInr?: number | null;
  note?: string;
  tr?: string;
}

/** Builds a canonical NPCI-compliant upi://pay URI with %20 spacing for maximum UPI app compatibility. */
export function buildUpiPaymentUri(opts: UpiUriOptions): string {
  const vpa = opts.payeeVpa.trim();
  if (!isValidUpiVpa(vpa)) return '';

  const pn = sanitizeUpiField(opts.payeeName || 'MONTAGE CORPORATION', 35) || 'MONTAGE CORPORATION';
  const params = new URLSearchParams();
  params.set('pa', vpa);
  params.set('pn', pn);

  if (typeof opts.amountInr === 'number' && Number.isFinite(opts.amountInr) && opts.amountInr > 0) {
    params.set('am', opts.amountInr.toFixed(2));
  }

  params.set('cu', 'INR');

  const tr = sanitizeUpiField(opts.tr || '', 30).replace(/\s+/g, '');
  if (tr) {
    params.set('tr', tr);
  }

  const tn = sanitizeUpiField(opts.note || 'Montage Purchase', 40);
  if (tn) {
    params.set('tn', tn);
  }

  return `upi://pay?${params.toString().replace(/\+/g, '%20')}`;
}

export type UpiAppId = 'phonepe' | 'gpay' | 'paytm';

const UPI_APP_PACKAGES: Record<UpiAppId, string> = {
  phonepe: 'com.phonepe.app',
  gpay: 'com.google.android.apps.nbu.paisa.user',
  paytm: 'net.one97.paytm'
};

export function buildAndroidUpiIntentUri(app: UpiAppId, upiUri: string): string {
  if (!upiUri || !upiUri.startsWith('upi://pay?')) return upiUri;
  const query = upiUri.slice('upi://pay?'.length);
  return `intent://pay?${query}#Intent;scheme=upi;package=${UPI_APP_PACKAGES[app]};end`;
}

export function createOrderNoteTag(prefix = 'MC'): string {
  const cleanPrefix = prefix.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 6) || 'MC';
  const rand = Math.random().toString(36).slice(2, 8).toUpperCase();
  const timePart = Date.now().toString(36).slice(-4).toUpperCase();
  return `${cleanPrefix}${timePart}${rand}`;
}
