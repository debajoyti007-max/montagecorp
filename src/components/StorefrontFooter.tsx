import React, { useEffect, useState } from 'react';
import { useEscapeKey } from '../utils/motion.ts';
import { CloseIcon } from './Icons.tsx';

export type PolicySlug = 'contact' | 'terms' | 'privacy' | 'refund';

const POLICY_TABS: { slug: PolicySlug; href: string; label: string }[] = [
  { slug: 'contact', href: '/contact', label: 'Contact Us' },
  { slug: 'terms', href: '/terms', label: 'Terms & Conditions' },
  { slug: 'privacy', href: '/privacy', label: 'Privacy Policy' },
  { slug: 'refund', href: '/refund', label: 'Refund & Cancellation' }
];

export function resolvePolicyFromPath(pathname: string): PolicySlug | null {
  const clean = pathname.replace(/\/+$/, '').toLowerCase();
  if (clean === '/contact' || clean === '/contact-us') return 'contact';
  if (clean === '/terms' || clean === '/terms-and-conditions') return 'terms';
  if (clean === '/privacy' || clean === '/privacy-policy') return 'privacy';
  if (clean === '/refund' || clean === '/refund-policy' || clean === '/cancellation-policy') return 'refund';
  return null;
}

const SUPPORT_EMAIL = 'debajoyti007@gmail.com';
const MERCHANT_NAME = 'Debajoyti Barman';

export const StorefrontFooter: React.FC<{
  brandName: string;
}> = ({ brandName }) => {
  const [activePolicy, setActivePolicy] = useState<PolicySlug | null>(() =>
    typeof window !== 'undefined' ? resolvePolicyFromPath(window.location.pathname) : null
  );

  const openPolicy = (slug: PolicySlug, e?: React.MouseEvent) => {
    e?.preventDefault();
    setActivePolicy(slug);
    const tab = POLICY_TABS.find((t) => t.slug === slug);
    if (tab && typeof window !== 'undefined' && window.location.pathname !== tab.href) {
      window.history.pushState({ policy: slug }, '', tab.href);
    }
  };

  const closePolicy = () => {
    setActivePolicy(null);
    if (typeof window !== 'undefined' && resolvePolicyFromPath(window.location.pathname)) {
      window.history.pushState({}, '', '/');
    }
  };

  useEscapeKey(Boolean(activePolicy), closePolicy);

  useEffect(() => {
    const onPopState = () => {
      setActivePolicy(resolvePolicyFromPath(window.location.pathname));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const title = brandName || 'MONTAGE CORPORATION';

  return (
    <>
      <footer className="site-footer" aria-label="Legal and Support">
        <div className="site-footer-meta">
          <strong>{title}</strong>
          <span>Operated by {MERCHANT_NAME}</span>
          <span>
            Support:{' '}
            <a href={`mailto:${SUPPORT_EMAIL}`} className="site-footer-link">
              {SUPPORT_EMAIL}
            </a>
          </span>
          <span>Payments powered by Razorpay (UPI · Cards · NetBanking)</span>
        </div>
        <nav className="site-footer-links" aria-label="Legal Policies">
          {POLICY_TABS.map((item) => (
            <a
              key={item.slug}
              href={item.href}
              className="site-footer-link"
              onClick={(e) => openPolicy(item.slug, e)}
            >
              {item.label}
            </a>
          ))}
        </nav>
      </footer>

      {activePolicy && (
        <div className="modal-backdrop" onClick={closePolicy}>
          <div className="modal-card modal-card-wide" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <div className="drawer-head" style={{ marginBottom: 12 }}>
              <strong style={{ fontFamily: 'var(--font-mono)', fontSize: 14 }}>
                {title} · {POLICY_TABS.find((t) => t.slug === activePolicy)?.label}
              </strong>
              <button type="button" className="btn-ghost" style={{ height: 28, padding: '0 8px' }} onClick={closePolicy}>
                <CloseIcon size={14} />
              </button>
            </div>

            <div className="pill-tabs" style={{ marginBottom: 14 }}>
              {POLICY_TABS.map((tab) => (
                <a
                  key={tab.slug}
                  href={tab.href}
                  className={`portal-switch-pill ${activePolicy === tab.slug ? 'is-active' : ''}`}
                  style={{ display: 'inline-flex', alignItems: 'center', textDecoration: 'none' }}
                  onClick={(e) => openPolicy(tab.slug, e)}
                >
                  {tab.label}
                </a>
              ))}
            </div>

            <div className="policy-body">
              {activePolicy === 'contact' && (
                <>
                  <p>
                    <strong>{title}</strong> is operated by <strong>{MERCHANT_NAME}</strong> for automated digital
                    software license distribution and wallet credit top-ups.
                  </p>
                  <div className="summary-box">
                    <div className="summary-row">
                      <span className="label">Merchant Name</span>
                      <span className="val">{MERCHANT_NAME} ({title})</span>
                    </div>
                    <div className="summary-row">
                      <span className="label">Support Email</span>
                      <span className="val">
                        <a href={`mailto:${SUPPORT_EMAIL}`} className="site-footer-link">
                          {SUPPORT_EMAIL}
                        </a>
                      </span>
                    </div>
                    <div className="summary-row">
                      <span className="label">Website</span>
                      <span className="val mono-code">https://montage-corporation.vercel.app</span>
                    </div>
                    <div className="summary-row">
                      <span className="label">Support Hours</span>
                      <span className="val">Monday – Sunday · Response within 24 hours</span>
                    </div>
                  </div>
                  <p>
                    For payment inquiries, include your Order ID (<code>MC_ORD_...</code> or <code>MC_DEP_...</code>)
                    and checkout email address so we can assist immediately.
                  </p>
                </>
              )}

              {activePolicy === 'terms' && (
                <>
                  <p>
                    By registering, purchasing software licenses, or adding wallet credits on <strong>{title}</strong>,
                    you agree to these Terms &amp; Conditions.
                  </p>
                  <ul>
                    <li>
                      <strong>Digital Products:</strong> All catalog items are digital software license keys with clearly
                      displayed duration validity and pricing in USD and INR prior to checkout.
                    </li>
                    <li>
                      <strong>Instant Fulfillment:</strong> Upon confirmed Razorpay payment capture or wallet credit
                      deduction, license keys are generated electronically and delivered in your account&apos;s{' '}
                      <strong>My Orders</strong> view.
                    </li>
                    <li>
                      <strong>Account Use:</strong> Purchased license keys are bound to the authorized device/HWID count
                      specified by the plan and may not be resold or shared outside authorized reseller portals.
                    </li>
                    <li>
                      <strong>Pricing &amp; Taxes:</strong> Display rates in INR are calculated dynamically using the
                      portal conversion rate shown on the storefront before initiating payment.
                    </li>
                  </ul>
                </>
              )}

              {activePolicy === 'privacy' && (
                <>
                  <p>
                    <strong>{title}</strong> respects your privacy and collects only the minimum information required
                    to fulfill digital license orders and maintain account security.
                  </p>
                  <ul>
                    <li>
                      <strong>Information Collected:</strong> Username, checkout email address, order identifiers,
                      device HWID verification status, and Razorpay payment/order reference IDs.
                    </li>
                    <li>
                      <strong>Payment Security:</strong> Card numbers, UPI PINs, and banking credentials are processed
                      directly by <strong>Razorpay</strong> under PCI-DSS compliant encryption and are never stored on
                      our servers.
                    </li>
                    <li>
                      <strong>No Third-Party Sharing:</strong> Customer emails and order logs are never sold or shared
                      with unrelated advertisers. Data is used strictly for fulfillment, fraud prevention, and support.
                    </li>
                    <li>
                      <strong>Data Requests:</strong> Email <a href={`mailto:${SUPPORT_EMAIL}`} className="site-footer-link">{SUPPORT_EMAIL}</a>{' '}
                      from your registered address to request account review or deletion.
                    </li>
                  </ul>
                </>
              )}

              {activePolicy === 'refund' && (
                <>
                  <p>
                    Because license keys are irreversible digital credentials provisioned automatically upon payment
                    confirmation, please review eligibility carefully before completing checkout.
                  </p>
                  <ul>
                    <li>
                      <strong>Cancelled Checkouts:</strong> Closing or cancelling the Razorpay modal before payment
                      completion cancels the pending request with zero charge.
                    </li>
                    <li>
                      <strong>Payment Captured Without Key Delivery:</strong> If payment was debited and fulfillment did
                      not appear right away, open <strong>My Orders</strong> and click <strong>Verify Payment</strong>,
                      or contact support with your Razorpay Payment ID for instant issuance or reversal.
                    </li>
                    <li>
                      <strong>Refund Eligibility:</strong> Full refunds are issued if a verified payment fails key
                      delivery (e.g., out-of-stock upstream failure) or if a duplicate payment occurred. Approved refunds
                      are returned to the original payment method via Razorpay within <strong>5–7 business days</strong>.
                    </li>
                    <li>
                      <strong>Non-Refundable Cases:</strong> Valid, activated license keys that have already been bound
                      to a device or consumed cannot be refunded once issued.
                    </li>
                  </ul>
                </>
              )}
            </div>

            <div className="modal-actions">
              <button type="button" className="btn-primary" onClick={closePolicy}>
                Back to Storefront
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
