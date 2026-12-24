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

export async function listInvoices(params?: {
  workspaceId?: string;
  page?: number;
  limit?: number;
  product?: string;
}): Promise<InvoiceListResult> {
  return callService<InvoiceListResult>(
    `${BILLING}.ListInvoices`,
    params?.workspaceId ?? "",
    params?.page ?? 1,
    params?.limit ?? 20,
    params?.product ?? "term",
  );
}
