export type CreatePaymentInput = {
  // required: every provider needs these
  bookingId: string;
  amount: number;
  currency: string;
  idempotencyKey: string;
  successUrl: string;

  // optional: some providers use them, some ignore them
  expiresAt?: Date;
  cancelUrl?: string;
  customer?: { name?: string; email?: string; phone?: string };
  items?: { name: string; amount: number; quantity: number }[];
  metadata?: Record<string, string>;

  // escape hatch for provider-specific settings
  providerOptions?: Record<string, unknown>;
};
export type CreatePaymentResult = {
  providerPaymentId: string;      // intention / session / order id
  redirectUrl?: string;           // hosted checkout
  clientSecret?: string;          // embedded checkout
  raw?: unknown;                  // optional, for logging only
};

export type RefundInput = {
  providerPaymentId: string;      // or the transaction id, see note below
  amount?: number;                // omit = full refund
  reason?: string;
  idempotencyKey: string;         // refund:{paymentId}
};

export type RefundResult = {
  providerRefundId: string;
  status: 'PENDING' | 'SUCCEEDED' | 'FAILED';
};

export type PaymentStatus = 'PENDING' | 'PAID' | 'FAILED' | 'EXPIRED' | 'REFUNDED';

export type RawWebhookRequest = {
  rawBody: Buffer;
  headers: Record<string, string | string[] | undefined>;
  query: Record<string, string>;   // Paymob puts its HMAC here
};

export type PaymentEvent = {
  eventId: string;              
  type: 'PAYMENT_SUCCEEDED' | 'PAYMENT_FAILED' | 'REFUND_SUCCEEDED' | 'IGNORED';
  providerPaymentId?: string;
  bookingId?: string;
  amount?: number;
  currency?: string;
};

export interface PaymentProvider {
  readonly name: string; // 'PAYMOB' | 'STRIPE' | 'MOCK'

  createPayment(input: CreatePaymentInput): Promise<CreatePaymentResult>;
  refund(input: RefundInput): Promise<RefundResult>;
  cancelPayment(providerPaymentId: string): Promise<void>;
  getPaymentStatus(providerPaymentId: string): Promise<PaymentStatus>;
  parseWebhook(req: RawWebhookRequest): Promise<PaymentEvent>;
}