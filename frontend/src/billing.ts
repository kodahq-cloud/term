import { callService } from "./lib/wails";

const BILLING = "github.com/kodahq-cloud/term/internal/billing.Service";

export interface InvoiceItem {
  id: string;
  workspaceId: string;
  type: string;
  amount: number;
  price: number;
  discountAmount: number;
  seats: number;
  periodStart: string;
  periodEnd: string;
  status: string;
  paymentUrl: string;
  paymentMethod: string;
  billingPeriod: string;
  voucherCode: string;
  product: string;
  products: string[];
  paidAt: string;
  createdAt: string;
}

export interface InvoiceListResult {
  invoices: InvoiceItem[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface PlanPricing {
  id: string;
  planId: string;
  billingPeriod: string;
  durationDays: number;
  originalPricePerSeat: number;
  discountedPricePerSeat: number;
  discountPercentage: number;
  currency: string;
}

export interface Plan {
  id: string;
  name: string;
  type: string;
  minSeats: number;
  maxSeats: number;
  includedSeats: number;
  features: string[];
  pricings: PlanPricing[];
  product: string;
  products: string[];
}

export interface PaymentMethodItem {
  paymentMethod: string;
  paymentName: string;
  paymentImage: string;
  totalFee: string;
  groupId: string;
  groupName: string;
  groupSortOrder: number;
  sortOrder: number;
  minAmount: number;
  provider: string;
}

export interface PaymentTransaction {
  reference: string;
  paymentUrl: string;
  vaNumber: string;
  qrString: string;
  amount: string;
  statusCode: string;
  statusMessage: string;
  provider: string;
  status: string;
}

export interface PaymentStatus {
  invoiceId: string;
  status: string;
  amount: string;
  statusCode: string;
  statusMessage: string;
  isPaid: boolean;
  provider: string;
}

export interface VoucherValidation {
  valid: boolean;
  message: string;
  voucherId: string;
  code: string;
  description: string;
  discountType: string;
  discountValue: number;
  originalAmount: number;
  discountAmount: number;
  finalAmount: number;
  trialDays: number;
}

export async function listInvoices(params?: {
  workspaceId?: string;
  page?: number;
  limit?: number;
  product?: string;
  statuses?: string[];
  search?: string;
}): Promise<InvoiceListResult> {
  if ((params?.statuses && params.statuses.length > 0) || (params?.search && params.search.trim() !== "")) {
    return callService<InvoiceListResult>(
      `${BILLING}.ListInvoicesFiltered`,
      params?.workspaceId ?? "",
      params?.page ?? 1,
      params?.limit ?? 10,
      params?.product ?? "term",
      params?.statuses ?? [],
      params?.search?.trim() ?? "",
    );
  }
  return callService<InvoiceListResult>(
    `${BILLING}.ListInvoices`,
    params?.workspaceId ?? "",
    params?.page ?? 1,
    params?.limit ?? 10,
    params?.product ?? "term",
  );
}

export async function getPlans(product = "term"): Promise<Plan[]> {
  return (await callService<Plan[]>(`${BILLING}.GetPlans`, product)) ?? [];
}

export async function validateVoucher(
  code: string,
  planId: string,
  planPricingId: string,
): Promise<VoucherValidation> {
  return callService<VoucherValidation>(
    `${BILLING}.ValidateVoucher`,
    code,
    planId,
    planPricingId,
  );
}

export async function getPaymentMethods(amount: number): Promise<PaymentMethodItem[]> {
  return (await callService<PaymentMethodItem[]>(`${BILLING}.GetPaymentMethods`, Math.round(amount))) ?? [];
}

export async function createInvoice(params: {
  workspaceId?: string;
  planId: string;
  planPricingId: string;
  seats?: number;
  voucherCode?: string;
  product?: string;
}): Promise<InvoiceItem> {
  return callService<InvoiceItem>(
    `${BILLING}.CreateInvoice`,
    params.workspaceId ?? "",
    params.planId,
    params.planPricingId,
    params.seats ?? 1,
    params.voucherCode ?? "",
    params.product ?? "term",
  );
}

export async function createPaymentTransaction(
  invoiceId: string,
  paymentMethod: string,
): Promise<PaymentTransaction> {
  return callService<PaymentTransaction>(
    `${BILLING}.CreatePaymentTransaction`,
    invoiceId,
    paymentMethod,
  );
}

export async function checkPaymentStatus(invoiceId: string): Promise<PaymentStatus> {
  return callService<PaymentStatus>(`${BILLING}.CheckPaymentStatus`, invoiceId);
}

export async function cancelInvoice(invoiceId: string): Promise<InvoiceItem> {
  return callService<InvoiceItem>(`${BILLING}.CancelInvoice`, invoiceId);
}
