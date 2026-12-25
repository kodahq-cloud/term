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

type PlanPricing struct {
	ID                     string  `json:"id"`
	PlanID                 string  `json:"planId"`
	BillingPeriod          string  `json:"billingPeriod"`
	DurationDays           int32   `json:"durationDays"`
	OriginalPricePerSeat   float64 `json:"originalPricePerSeat"`
	DiscountedPricePerSeat float64 `json:"discountedPricePerSeat"`
	DiscountPercentage     float64 `json:"discountPercentage"`
	Currency               string  `json:"currency"`
}

type Plan struct {
	ID            string        `json:"id"`
	Name          string        `json:"name"`
	Type          string        `json:"type"`
	MinSeats      int32         `json:"minSeats"`
	MaxSeats      int32         `json:"maxSeats"`
	IncludedSeats int32         `json:"includedSeats"`
	Features      []string      `json:"features"`
	Pricings      []PlanPricing `json:"pricings"`
	Product       string        `json:"product"`
	Products      []string      `json:"products"`
}

type PaymentMethodItem struct {
	PaymentMethod  string `json:"paymentMethod"`
	PaymentName    string `json:"paymentName"`
	PaymentImage   string `json:"paymentImage"`
	TotalFee       string `json:"totalFee"`
	GroupID        string `json:"groupId"`
	GroupName      string `json:"groupName"`
	GroupSortOrder int32  `json:"groupSortOrder"`
	SortOrder      int32  `json:"sortOrder"`
	MinAmount      int64  `json:"minAmount"`
	Provider       string `json:"provider"`
}

type PaymentTransaction struct {
	Reference     string `json:"reference"`
	PaymentURL    string `json:"paymentUrl"`
	VANumber      string `json:"vaNumber"`
	QRString      string `json:"qrString"`
	Amount        string `json:"amount"`
	StatusCode    string `json:"statusCode"`
	StatusMessage string `json:"statusMessage"`
	Provider      string `json:"provider"`
	Status        string `json:"status"`
}

type PaymentStatus struct {
	InvoiceID     string `json:"invoiceId"`
	Status        string `json:"status"`
	Amount        string `json:"amount"`
	StatusCode    string `json:"statusCode"`
	StatusMessage string `json:"statusMessage"`
	IsPaid        bool   `json:"isPaid"`
	Provider      string `json:"provider"`
}

type VoucherValidation struct {
	Valid          bool    `json:"valid"`
	Message        string  `json:"message"`
	VoucherID      string  `json:"voucherId"`
	Code           string  `json:"code"`
	Description    string  `json:"description"`
	DiscountType   string  `json:"discountType"`
	DiscountValue  float64 `json:"discountValue"`
	OriginalAmount float64 `json:"originalAmount"`
	DiscountAmount float64 `json:"discountAmount"`
	FinalAmount    float64 `json:"finalAmount"`
	TrialDays      int32   `json:"trialDays"`
}

func invToItem(inv *platformv1.Invoice) InvoiceItem {
	return InvoiceItem{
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
	}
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
		items = append(items, invToItem(inv))
	}

	return &InvoiceListResult{
		Invoices:   items,
		Total:      res.GetTotal(),
		Page:       res.GetPage(),
		Limit:      res.GetLimit(),
		TotalPages: res.GetTotalPages(),
	}, nil
}

func (s *Service) GetPlans(product string) ([]Plan, error) {
	_, token, _, ok := auth.CurrentSession()
	if !ok || token == "" {
		return nil, errors.New("please sign in first")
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
	res, err := client.GetPlans(ctx, &platformv1.GetPlansRequest{
		Product: product,
	})
	if err != nil {
		return nil, auth.CleanError(err)
	}

	out := make([]Plan, 0, len(res.GetPlans()))
	for _, p := range res.GetPlans() {
		pricings := make([]PlanPricing, 0, len(p.GetPricings()))
		for _, pr := range p.GetPricings() {
			pricings = append(pricings, PlanPricing{
				ID:                     pr.GetId(),
				PlanID:                 pr.GetPlanId(),
				BillingPeriod:          pr.GetBillingPeriod(),
				DurationDays:           pr.GetDurationDays(),
				OriginalPricePerSeat:   pr.GetOriginalPricePerSeat(),
				DiscountedPricePerSeat: pr.GetDiscountedPricePerSeat(),
				DiscountPercentage:     pr.GetDiscountPercentage(),
				Currency:               pr.GetCurrency(),
			})
		}
		out = append(out, Plan{
			ID:            p.GetId(),
			Name:          p.GetName(),
			Type:          p.GetType(),
			MinSeats:      p.GetMinSeats(),
			MaxSeats:      p.GetMaxSeats(),
			IncludedSeats: p.GetIncludedSeats(),
			Features:      p.GetFeatures(),
			Pricings:      pricings,
			Product:       p.GetProduct(),
			Products:      p.GetProducts(),
		})
	}
	return out, nil
}

func (s *Service) ValidateVoucher(code, planID, planPricingID string) (*VoucherValidation, error) {
	_, token, _, ok := auth.CurrentSession()
	if !ok || token == "" {
		return nil, errors.New("please sign in first")
	}

	conn, err := auth.DialGRPC()
	if err != nil {
		return nil, err
	}
	defer func() { _ = conn.Close() }()

	ctx, cancel := context.WithTimeout(auth.WithAuth(context.Background(), token), 15*time.Second)
	defer cancel()

	client := platformv1.NewInvoiceServiceClient(conn)
	res, err := client.ValidateVoucher(ctx, &platformv1.ValidateVoucherRequest{
		Code:          strings.TrimSpace(code),
		PlanId:        strings.TrimSpace(planID),
		PlanPricingId: strings.TrimSpace(planPricingID),
	})
	if err != nil {
		return nil, auth.CleanError(err)
	}
	return &VoucherValidation{
		Valid:          res.GetValid(),
		Message:        res.GetMessage(),
		VoucherID:      res.GetVoucherId(),
		Code:           res.GetCode(),
		Description:    res.GetDescription(),
		DiscountType:   res.GetDiscountType(),
		DiscountValue:  res.GetDiscountValue(),
		OriginalAmount: res.GetOriginalAmount(),
		DiscountAmount: res.GetDiscountAmount(),
		FinalAmount:    res.GetFinalAmount(),
		TrialDays:      res.GetTrialDays(),
	}, nil
}

func (s *Service) GetPaymentMethods(amount int64) ([]PaymentMethodItem, error) {
	_, token, _, ok := auth.CurrentSession()
	if !ok || token == "" {
		return nil, errors.New("please sign in first")
	}

	conn, err := auth.DialGRPC()
	if err != nil {
		return nil, err
	}
	defer func() { _ = conn.Close() }()

	ctx, cancel := context.WithTimeout(auth.WithAuth(context.Background(), token), 15*time.Second)
	defer cancel()

	client := platformv1.NewInvoiceServiceClient(conn)
	res, err := client.GetPaymentMethods(ctx, &platformv1.GetPaymentMethodsRequest{
		Amount: amount,
	})
	if err != nil {
		return nil, auth.CleanError(err)
	}

	out := make([]PaymentMethodItem, 0, len(res.GetPaymentFee()))
	for _, p := range res.GetPaymentFee() {
		out = append(out, PaymentMethodItem{
			PaymentMethod:  p.GetPaymentMethod(),
			PaymentName:    p.GetPaymentName(),
			PaymentImage:   p.GetPaymentImage(),
			TotalFee:       p.GetTotalFee(),
			GroupID:        p.GetGroupId(),
			GroupName:      p.GetGroupName(),
			GroupSortOrder: p.GetGroupSortOrder(),
			SortOrder:      p.GetSortOrder(),
			MinAmount:      p.GetMinAmount(),
			Provider:       p.GetProvider(),
		})
	}
	return out, nil
}

func (s *Service) CreateInvoice(workspaceID, planID, planPricingID string, seats int32, voucherCode, product string) (*InvoiceItem, error) {
	_, token, _, ok := auth.CurrentSession()
	if !ok || token == "" {
		return nil, errors.New("please sign in first")
	}

	if seats <= 0 {
		seats = 1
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
	res, err := client.CreateInvoice(ctx, &platformv1.CreateInvoiceRequest{
		WorkspaceId:   strings.TrimSpace(workspaceID),
		PlanId:        strings.TrimSpace(planID),
		PlanPricingId: strings.TrimSpace(planPricingID),
		Seats:         seats,
		VoucherCode:   strings.TrimSpace(voucherCode),
		Product:       product,
	})
	if err != nil {
		return nil, auth.CleanError(err)
	}
	if res.GetInvoice() == nil {
		return nil, errors.New("empty invoice response")
	}
	item := invToItem(res.GetInvoice())
	return &item, nil
}

func (s *Service) CreatePaymentTransaction(invoiceID, paymentMethod string) (*PaymentTransaction, error) {
	_, token, _, ok := auth.CurrentSession()
	if !ok || token == "" {
		return nil, errors.New("please sign in first")
	}

	conn, err := auth.DialGRPC()
	if err != nil {
		return nil, err
	}
	defer func() { _ = conn.Close() }()

	ctx, cancel := context.WithTimeout(auth.WithAuth(context.Background(), token), 15*time.Second)
	defer cancel()

	client := platformv1.NewInvoiceServiceClient(conn)
	res, err := client.CreatePaymentTransaction(ctx, &platformv1.CreatePaymentTransactionRequest{
		InvoiceId:     strings.TrimSpace(invoiceID),
		PaymentMethod: strings.TrimSpace(paymentMethod),
	})
	if err != nil {
		return nil, auth.CleanError(err)
	}
	return &PaymentTransaction{
		Reference:     res.GetReference(),
		PaymentURL:    res.GetPaymentUrl(),
		VANumber:      res.GetVaNumber(),
		QRString:      res.GetQrString(),
		Amount:        res.GetAmount(),
		StatusCode:    res.GetStatusCode(),
		StatusMessage: res.GetStatusMessage(),
		Provider:      res.GetProvider(),
		Status:        res.GetStatus(),
	}, nil
}

func (s *Service) CheckPaymentStatus(invoiceID string) (*PaymentStatus, error) {
	_, token, _, ok := auth.CurrentSession()
	if !ok || token == "" {
		return nil, errors.New("please sign in first")
	}

	conn, err := auth.DialGRPC()
	if err != nil {
		return nil, err
	}
	defer func() { _ = conn.Close() }()

	ctx, cancel := context.WithTimeout(auth.WithAuth(context.Background(), token), 15*time.Second)
	defer cancel()

	client := platformv1.NewInvoiceServiceClient(conn)
	res, err := client.CheckPaymentStatus(ctx, &platformv1.CheckPaymentStatusRequest{
		InvoiceId: strings.TrimSpace(invoiceID),
	})
	if err != nil {
		return nil, auth.CleanError(err)
	}
	return &PaymentStatus{
		InvoiceID:     res.GetInvoiceId(),
		Status:        res.GetStatus(),
		Amount:        res.GetAmount(),
		StatusCode:    res.GetStatusCode(),
		StatusMessage: res.GetStatusMessage(),
		IsPaid:        res.GetIsPaid(),
		Provider:      res.GetProvider(),
	}, nil
}

func (s *Service) CancelInvoice(invoiceID string) (*InvoiceItem, error) {
	_, token, _, ok := auth.CurrentSession()
	if !ok || token == "" {
		return nil, errors.New("please sign in first")
	}

	conn, err := auth.DialGRPC()
	if err != nil {
		return nil, err
	}
	defer func() { _ = conn.Close() }()

	ctx, cancel := context.WithTimeout(auth.WithAuth(context.Background(), token), 15*time.Second)
	defer cancel()

	client := platformv1.NewInvoiceServiceClient(conn)
	res, err := client.CancelInvoice(ctx, &platformv1.CancelInvoiceRequest{
		InvoiceId: strings.TrimSpace(invoiceID),
	})
	if err != nil {
		return nil, auth.CleanError(err)
	}
	if res.GetInvoice() == nil {
		return nil, errors.New("empty invoice response")
	}
	item := invToItem(res.GetInvoice())
	return &item, nil
}
