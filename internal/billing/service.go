package billing

import (
	"context"
	"errors"
	"strings"
	"time"

	platformv1 "github.com/kodahq-cloud/proto/gen/go/platform/v1"
	"github.com/kodahq-cloud/term/internal/auth"
)

type InvoiceItem struct {
	ID             string   `json:"id"`
	WorkspaceID    string   `json:"workspaceId"`
	Type           string   `json:"type"`
	Amount         int64    `json:"amount"`
	Price          float64  `json:"price"`
	DiscountAmount float64  `json:"discountAmount"`
	Seats          int32    `json:"seats"`
	PeriodStart    string   `json:"periodStart"`
	PeriodEnd      string   `json:"periodEnd"`
	Status         string   `json:"status"`
	PaymentURL     string   `json:"paymentUrl"`
	PaymentMethod  string   `json:"paymentMethod"`
	BillingPeriod  string   `json:"billingPeriod"`
	VoucherCode    string   `json:"voucherCode"`
	Product        string   `json:"product"`
	Products       []string `json:"products"`
	PaidAt         string   `json:"paidAt"`
	CreatedAt      string   `json:"createdAt"`
}

type InvoiceListResult struct {
	Invoices   []InvoiceItem `json:"invoices"`
	Total      int32         `json:"total"`
	Page       int32         `json:"page"`
	Limit      int32         `json:"limit"`
	TotalPages int32         `json:"totalPages"`
}

type Service struct{}

func NewService() *Service {
	return &Service{}
}

func formatInvoiceStatus(st platformv1.InvoiceStatus) string {
	switch st {
	case platformv1.InvoiceStatus_INVOICE_STATUS_PAID:
		return "paid"
	case platformv1.InvoiceStatus_INVOICE_STATUS_PENDING:
		return "pending"
	case platformv1.InvoiceStatus_INVOICE_STATUS_EXPIRED:
		return "expired"
	case platformv1.InvoiceStatus_INVOICE_STATUS_CANCELLED:
		return "cancelled"
	default:
		return strings.ToLower(strings.TrimPrefix(st.String(), "INVOICE_STATUS_"))
	}
}

func formatInvoiceType(t platformv1.InvoiceType) string {
	switch t {
	case platformv1.InvoiceType_INVOICE_TYPE_SUBSCRIPTION:
		return "subscription"
	case platformv1.InvoiceType_INVOICE_TYPE_RENEWAL:
		return "renewal"
	case platformv1.InvoiceType_INVOICE_TYPE_ADDON:
		return "addon"
	default:
		return strings.ToLower(strings.TrimPrefix(t.String(), "INVOICE_TYPE_"))
	}
}

func (s *Service) ListInvoices(workspaceID string, page, limit int32, product string) (*InvoiceListResult, error) {
	_, token, _, ok := auth.CurrentSession()
	if !ok || token == "" {
		return nil, errors.New("please sign in first")
	}

	if page <= 0 {
		page = 1
	}
	if limit <= 0 || limit > 100 {
		limit = 20
	}
	product = strings.TrimSpace(product)
	if product == "" {
		product = "term"
	}

	conn, err := auth.DialGRPC()
	if err != nil {
		return nil, err
	}
	defer func() { _ = conn.Close() }()

	ctx, cancel := context.WithTimeout(auth.WithAuth(context.Background(), token), 15*time.Second)
	defer cancel()

	client := platformv1.NewInvoiceServiceClient(conn)
	res, err := client.ListInvoices(ctx, &platformv1.ListInvoicesRequest{
		WorkspaceId: strings.TrimSpace(workspaceID),
		Page:        page,
		Limit:       limit,
		Product:     product,
	})
	if err != nil {
		return nil, auth.CleanError(err)
	}

	items := make([]InvoiceItem, 0, len(res.GetInvoices()))
	for _, inv := range res.GetInvoices() {
		items = append(items, InvoiceItem{
			ID:             inv.GetId(),
			WorkspaceID:    inv.GetWorkspaceId(),
			Type:           formatInvoiceType(inv.GetType()),
			Amount:         inv.GetAmount(),
			Price:          inv.GetPrice(),
			DiscountAmount: inv.GetDiscountAmount(),
			Seats:          inv.GetSeats(),
			PeriodStart:    inv.GetPeriodStart(),
			PeriodEnd:      inv.GetPeriodEnd(),
			Status:         formatInvoiceStatus(inv.GetStatus()),
			PaymentURL:     inv.GetPaymentUrl(),
			PaymentMethod:  inv.GetPaymentMethod(),
			BillingPeriod:  inv.GetBillingPeriod(),
			VoucherCode:    inv.GetVoucherCode(),
			Product:        inv.GetProduct(),
			Products:       inv.GetProducts(),
			PaidAt:         inv.GetPaidAt(),
			CreatedAt:      inv.GetCreatedAt(),
		})
	}

	return &InvoiceListResult{
		Invoices:   items,
		Total:      res.GetTotal(),
		Page:       res.GetPage(),
		Limit:      res.GetLimit(),
		TotalPages: res.GetTotalPages(),
	}, nil
}
