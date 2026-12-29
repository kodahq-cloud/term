package billing

import (
	"errors"

	corebilling "github.com/kodahq-cloud/core/billing"
	"github.com/kodahq-cloud/term/internal/auth"
)

type InvoiceItem = corebilling.InvoiceItem
type InvoiceListResult = corebilling.InvoiceListResult
type PlanPricing = corebilling.PlanPricing
type Plan = corebilling.Plan
type PaymentMethodItem = corebilling.PaymentMethodItem
type PaymentTransaction = corebilling.PaymentTransaction
type PaymentStatus = corebilling.PaymentStatus
type VoucherValidation = corebilling.VoucherValidation

type Service struct {
	client *corebilling.Client
}

func NewService() *Service {
	return &Service{
		client: corebilling.NewClient(corebilling.Config{
			Dial: auth.DialGRPC,
			GetToken: func() (string, error) {
				_, token, _, ok := auth.CurrentSession()
				if !ok || token == "" {
					return "", errors.New("please sign in first")
				}
				return token, nil
			},
			CleanError:     auth.CleanError,
			DefaultProduct: "term",
		}),
	}
}

func (s *Service) ListInvoices(workspaceID string, page, limit int32, product string) (*InvoiceListResult, error) {
	return s.client.ListInvoices(workspaceID, page, limit, product)
}

func (s *Service) ListInvoicesFiltered(workspaceID string, page, limit int32, product string, statuses []string, search string) (*InvoiceListResult, error) {
	return s.client.ListInvoicesFiltered(workspaceID, page, limit, product, statuses, search)
}

func (s *Service) GetPlans(product string) ([]Plan, error) {
	return s.client.GetPlans(product)
}

func (s *Service) ValidateVoucher(code, planID, planPricingID string) (*VoucherValidation, error) {
	return s.client.ValidateVoucher(code, planID, planPricingID)
}

func (s *Service) GetPaymentMethods(amount int64) ([]PaymentMethodItem, error) {
	return s.client.GetPaymentMethods(amount)
}

func (s *Service) CreateInvoice(workspaceID, planID, planPricingID string, seats int32, voucherCode, product string) (*InvoiceItem, error) {
	return s.client.CreateInvoice(workspaceID, planID, planPricingID, seats, voucherCode, product)
}

func (s *Service) CreatePaymentTransaction(invoiceID, paymentMethod string) (*PaymentTransaction, error) {
	return s.client.CreatePaymentTransaction(invoiceID, paymentMethod)
}

func (s *Service) CheckPaymentStatus(invoiceID string) (*PaymentStatus, error) {
	return s.client.CheckPaymentStatus(invoiceID)
}

func (s *Service) CancelInvoice(invoiceID string) (*InvoiceItem, error) {
	return s.client.CancelInvoice(invoiceID)
}
