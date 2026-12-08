import React, { useEffect, useMemo, useState } from 'react';
import { buildAndroidUpiIntentUri, buildUpiPaymentUri, createOrderNoteTag, isValidUpiVpa } from '../utils/upi.ts';
import { CopyIcon } from './Icons.tsx';

interface UpiPaymentBoxProps {
  upiId: string;
  payeeName: string;
  amountInr: number | null;
  amountUsd?: number;
  itemTitle: string;
  onNotify?: (kind: 'success' | 'error' | 'info', msg: string) => void;
  compact?: boolean;
}

export const UpiPaymentBox: React.FC<UpiPaymentBoxProps> = ({
  upiId,
  payeeName,
  amountInr,
  amountUsd,
  itemTitle,
  onNotify,
  compact = false
}) => {
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [refTag] = useState(() => createOrderNoteTag('MCREF'));
  const [secondsLeft, setSecondsLeft] = useState(300);

  const validVpa = isValidUpiVpa(upiId);

  const upiUri = useMemo(() => {
    if (!validVpa) return '';
    return buildUpiPaymentUri({
      payeeVpa: upiId,
      payeeName,
      amountInr,
      note: itemTitle,
      tr: refTag
    });
  }, [validVpa, upiId, payeeName, amountInr, itemTitle, refTag]);

  useEffect(() => {
    if (compact) return;
    setSecondsLeft(300);
    const id = window.setInterval(() => {
      setSecondsLeft((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(id);
  }, [upiUri, compact]);

  useEffect(() => {
    let active = true;
    if (!upiUri) {
      setQrDataUrl('');
      return;
    }
    void import('qrcode')
      .then((mod) =>
        mod.default.toDataURL(upiUri, {
          errorCorrectionLevel: 'H',
          margin: 2,
          width: compact ? 200 : 232,
          color: {
            dark: '#080e17',
            light: '#ffffff'
          }
        })
      )
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [upiUri, compact]);

  const mins = String(Math.floor(secondsLeft / 60)).padStart(2, '0');
  const secs = String(secondsLeft % 60).padStart(2, '0');

  if (!validVpa) {
    return (
      <div className="upi-qr-shell">
        <div style={{ fontSize: 12, color: '#fca5a5', textAlign: 'center', padding: 10 }}>
          Merchant UPI ID is not configured yet. Ask the owner to set a valid UPI VPA in Gateway Settings.
        </div>
      </div>
    );
  }

  const phonepeHref = buildAndroidUpiIntentUri('phonepe', upiUri);
  const gpayHref = buildAndroidUpiIntentUri('gpay', upiUri);
  const paytmHref = buildAndroidUpiIntentUri('paytm', upiUri);
  const isAndroid = typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent);

  const handleUpiAppClick = (e: React.MouseEvent<HTMLAnchorElement>, appName: string) => {
    if (!isAndroid) {
      e.preventDefault();
      navigator.clipboard.writeText(upiUri).catch(() => {});
      onNotify?.('info', `Copied ${appName} UPI payment link — scan the QR above with PhonePe/GPay.`);
    }
  };

  return (
    <div className="upi-qr-shell">
      <div className="upi-qr-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
          <span className="upi-live-dot" />
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 11, fontWeight: 800, letterSpacing: '0.07em', color: '#8ee0ff', fontFamily: 'var(--font-mono)' }}>
              {amountInr && amountInr > 0 ? 'DYNAMIC ITEM QR' : 'MERCHANT UPI STAND QR'}
            </div>
            <div style={{ fontSize: 11, color: 'var(--ink-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {itemTitle}
            </div>
          </div>
        </div>
        {!compact && (
          <div style={{ textAlign: 'right', flexShrink: 0 }}>
            {amountInr && amountInr > 0 && (
              <div className="mono-code tabular" style={{ fontSize: 14, fontWeight: 800, color: 'var(--amber)' }}>
                ₹{amountInr.toFixed(0)}
              </div>
            )}
            <div className="mono-code tabular" style={{ fontSize: 10, color: secondsLeft > 0 ? '#49e6a8' : '#fca5a5' }}>
              {secondsLeft > 0 ? `EXP ${mins}:${secs}` : 'SESSION EXPIRED'}
            </div>
          </div>
        )}
      </div>

      <div className="upi-qr-stage">
        <div className="upi-qr-card">
          <span className="upi-corner tl" />
          <span className="upi-corner tr" />
          <span className="upi-corner bl" />
          <span className="upi-corner br" />
          {qrDataUrl ? (
            <img
              src={qrDataUrl}
              alt={`UPI Payment QR for ${itemTitle}`}
              className="upi-qr-img"
              width={compact ? 176 : 196}
              height={compact ? 176 : 196}
            />
          ) : (
            <div
              style={{
                width: compact ? 176 : 196,
                height: compact ? 176 : 196,
                display: 'grid',
                placeItems: 'center',
                color: '#0b111b',
                fontSize: 12,
                fontFamily: 'var(--font-mono)'
              }}
            >
              Generating QR...
            </div>
          )}
          <div className="upi-center-badge" aria-hidden="true">
            पे
          </div>
        </div>

        <div className="upi-vpa-bar">
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 10, color: 'var(--ink-dim)', fontFamily: 'var(--font-mono)', letterSpacing: '0.06em' }}>
              PAY TO UPI ID (SBI / PHONEPE)
            </div>
            <div className="mono-code" style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink)', wordBreak: 'break-all' }}>
              {upiId}
            </div>
          </div>
          <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
            <button
              type="button"
              className="btn-ghost"
              style={{ height: 30, padding: '0 9px', fontSize: 11 }}
              onClick={() => {
                navigator.clipboard.writeText(upiId).catch(() => {});
                onNotify?.('success', `Copied UPI ID: ${upiId}`);
              }}
            >
              <CopyIcon size={12} />
              <span>Copy VPA</span>
            </button>
            {qrDataUrl && (
              <a
                href={qrDataUrl}
                download={`montage-upi-${refTag.toLowerCase()}.png`}
                className="btn-ghost"
                style={{ height: 30, padding: '0 9px', fontSize: 11, textDecoration: 'none' }}
              >
                Save QR
              </a>
            )}
          </div>
        </div>

        {!compact && (
          <>
            <div className="upi-app-row">
              <a href={phonepeHref} onClick={(e) => handleUpiAppClick(e, 'PhonePe')} className="upi-app-btn phonepe">
                PhonePe
              </a>
              <a href={gpayHref} onClick={(e) => handleUpiAppClick(e, 'Google Pay')} className="upi-app-btn gpay">
                GPay
              </a>
              <a href={paytmHref} onClick={(e) => handleUpiAppClick(e, 'Paytm')} className="upi-app-btn paytm">
                Paytm
              </a>
              <a href={upiUri} onClick={(e) => handleUpiAppClick(e, 'UPI')} className="upi-app-btn generic">
                Any UPI App
              </a>
            </div>
            <div style={{ fontSize: 11, color: 'var(--ink-muted)', textAlign: 'center', lineHeight: 1.45 }}>
              Scan above for{' '}
              <strong style={{ color: '#49e6a8' }}>
                {amountInr && amountInr > 0 ? `₹${amountInr.toFixed(0)}` : 'any amount'}
              </strong>
              {amountUsd !== undefined ? ` ($${amountUsd.toFixed(2)} USDT)` : ''} — item &amp; amount auto-fill. After paying, paste your 12-digit UTR below.
            </div>
          </>
        )}
      </div>
    </div>
  );
};
