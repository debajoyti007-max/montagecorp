export type SupportedPaymentProvider = 'none' | 'phonepe' | 'cashfree' | 'payu' | 'upi';

export interface PaymentGatewayStatusPublic {
  configured: boolean;
  provider: SupportedPaymentProvider;
  label: string;
  currency: 'INR';
  depositEndpoint: string;
  checkoutEndpoint: string;
}

export function getPaymentGatewayStatus(): PaymentGatewayStatusPublic {
  const rawProvider = (process.env.PAYMENT_GATEWAY_PROVIDER || '').trim().toLowerCase();
  const provider: SupportedPaymentProvider =
    rawProvider === 'phonepe' ||
    rawProvider === 'cashfree' ||
    rawProvider === 'payu' ||
    rawProvider === 'upi'
      ? rawProvider
      : 'none';

  const hasCredentials = Boolean(
    (process.env.PAYMENT_GATEWAY_MERCHANT_ID || '').trim() &&
      (process.env.PAYMENT_GATEWAY_SECRET_KEY || process.env.PAYMENT_GATEWAY_SALT_KEY || '').trim()
  );

  const labelMap: Record<SupportedPaymentProvider, string> = {
    none: 'Not Connected (Awaiting Gateway)',
    phonepe: 'PhonePe Business UPI',
    cashfree: 'Cashfree Payment Gateway',
    payu: 'PayU Payments',
    upi: 'UPI Payment Gateway'
  };

  return {
    configured: provider !== 'none' && hasCredentials,
    provider,
    label: labelMap[provider],
    currency: 'INR',
    depositEndpoint: '/api/deposits',
    checkoutEndpoint: '/api/buyer/public'
  };
}
