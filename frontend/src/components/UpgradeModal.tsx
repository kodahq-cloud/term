import { useCallback, useEffect, useMemo, useState } from "react";
import {
  cancelInvoice,
  checkPaymentStatus,
  createInvoice,
  createPaymentTransaction,
  getPaymentMethods,
  getPlans,
  validateVoucher,
  type InvoiceItem,
  type PaymentMethodItem,
  type PaymentTransaction,
  type Plan,
  type PlanPricing,
  type VoucherValidation,
} from "../billing";
import { openDownloadURL } from "../update";
import { Icon } from "./Icon";

interface Props {
  isPro: boolean;
  workspaceId?: string;
  onClose: () => void;
  onUpgraded: () => Promise<void> | void;
  onInvoiceChanged?: () => void;
}

function formatIDR(amount: number): string {
  try {
    return `Rp ${new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 }).format(Math.round(amount || 0))}`;
  } catch {
    return `Rp ${Math.round(amount || 0)}`;
  }
}

function formatPeriod(period?: string, days?: number): string {
  if (!period) return days ? `${days} days` : "Plan";
  const lower = period.toLowerCase();
  if (lower === "monthly") return "Monthly";
  if (lower === "yearly" || lower === "annual") return "Yearly";
  if (lower === "quarterly") return "Quarterly";
  return period.charAt(0).toUpperCase() + period.slice(1).toLowerCase();
}

export default function UpgradeModal({ isPro, workspaceId, onClose, onUpgraded, onInvoiceChanged }: Props) {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [selectedPricing, setSelectedPricing] = useState<PlanPricing | null>(null);
  const [voucherCode, setVoucherCode] = useState("");
  const [voucherResult, setVoucherResult] = useState<VoucherValidation | null>(null);
  const [paymentMethods, setPaymentMethods] = useState<PaymentMethodItem[]>([]);
  const [selectedMethod, setSelectedMethod] = useState("");
  const [invoice, setInvoice] = useState<InvoiceItem | null>(null);
  const [paymentTx, setPaymentTx] = useState<PaymentTransaction | null>(null);

  const [loadingPlans, setLoadingPlans] = useState(true);
  const [loadingMethods, setLoadingMethods] = useState(false);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [planTab, setPlanTab] = useState<"free" | "pro" | "all">("pro");
  const [successMsg, setSuccessMsg] = useState("");
  const [pendingPricing, setPendingPricing] = useState<PlanPricing | null>(null);

  const paidPlans = useMemo(
    () => plans.filter((p) => p.type?.toLowerCase() !== "free" && (p.pricings?.length ?? 0) > 0),
    [plans],
  );

  const activePlan = useMemo(() => {
    if (selectedPricing) {
      const match = paidPlans.find((p) => p.id === selectedPricing.planId);
      if (match) return match;
    }
    return paidPlans.find((p) => p.type?.toLowerCase() === "pro") || paidPlans[0] || null;
  }, [paidPlans, selectedPricing]);

  useEffect(() => {
    let cancelled = false;
    setLoadingPlans(true);
    setError("");
    getPlans("term")
      .then((list) => {
        if (cancelled) return;
        setPlans(list);
        const paid = list.filter((p) => p.type?.toLowerCase() !== "free" && (p.pricings?.length ?? 0) > 0);
        const firstPlan = paid.find((p) => p.type?.toLowerCase() === "pro") || paid[0];
        if (firstPlan && firstPlan.pricings.length > 0) {
          setSelectedPricing(firstPlan.pricings[0]);
        }
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setLoadingPlans(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const originalPrice = selectedPricing ? Number(selectedPricing.originalPricePerSeat || 0) : 0;
  const baseAmount = selectedPricing ? Number(selectedPricing.discountedPricePerSeat || 0) : 0;
  const hasDirectDiscount = originalPrice > 0 && originalPrice > baseAmount;
  const isTrialVoucher = Boolean(
    voucherResult?.valid && voucherResult.discountType?.toLowerCase() === "free_trial",
  );
  const trialDays = Number(voucherResult?.trialDays || 0);
  const voucherDiscountAmount =
    voucherResult?.valid && !isTrialVoucher ? Number(voucherResult.discountAmount || 0) : 0;

  const selectedAmount = useMemo(() => {
    if (!selectedPricing) return 0;
    if (isTrialVoucher) return 0;
    return Math.round(
      voucherResult?.valid ? voucherResult.finalAmount : selectedPricing.discountedPricePerSeat,
    );
  }, [selectedPricing, voucherResult, isTrialVoucher]);

  useEffect(() => {
    setVoucherResult(null);
  }, [selectedPricing?.id]);

  useEffect(() => {
    if (!selectedPricing || invoice) return;
    if (selectedAmount <= 0) {
      setPaymentMethods([]);
      setSelectedMethod("");
      return;
    }

    let cancelled = false;
    setLoadingMethods(true);
    getPaymentMethods(selectedAmount)
      .then((methods) => {
        if (cancelled) return;
        const list = (methods || []).filter(Boolean);
        setPaymentMethods(list);
        if (list.length > 0) {
          setSelectedMethod((prev) =>
            list.some((m) => m.paymentMethod === prev) ? prev : list[0].paymentMethod,
          );
        } else {
          setSelectedMethod("");
        }
      })
      .catch(() => {
        if (!cancelled) setPaymentMethods([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingMethods(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedPricing, selectedAmount, invoice]);

  const groupedMethods = useMemo(() => {
    const groups = new Map<string, { label: string; sortOrder: number; items: PaymentMethodItem[] }>();
    for (const pm of paymentMethods) {
      const gid = (pm.groupId || "other").trim();
      const label = (pm.groupName || "").trim() || "Payment Methods";
      const existing = groups.get(gid);
      if (existing) {
        existing.items.push(pm);
      } else {
        groups.set(gid, { label, sortOrder: pm.groupSortOrder ?? 0, items: [pm] });
      }
    }
    return Array.from(groups.values())
      .sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label))
      .map((g) => ({
        ...g,
        items: [...g.items].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0)),
      }));
  }, [paymentMethods]);

  const selectedMethodItem =
    selectedAmount > 0 ? paymentMethods.find((m) => m.paymentMethod === selectedMethod) : undefined;
  const paymentFee = selectedMethodItem ? Number(selectedMethodItem.totalFee || 0) : 0;
  const grandTotal = selectedAmount + paymentFee;

  const copyValue = (key: string, val: string) => {
    if (!val) return;
    navigator.clipboard.writeText(val).catch(() => {});
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1500);
  };

  const handleApplyVoucher = async () => {
    if (!voucherCode.trim() || !activePlan || !selectedPricing) return;
    setBusy(true);
    setError("");
    try {
      const res = await validateVoucher(voucherCode.trim(), activePlan.id, selectedPricing.id);
      setVoucherResult(res);
      if (!res.valid) {
        setError(res.message || "Invalid voucher code.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCheckout = async () => {
    if (!activePlan || !selectedPricing) return;
    setBusy(true);
    setError("");
    try {
      const inv = await createInvoice({
        workspaceId: workspaceId || "",
        planId: activePlan.id,
        planPricingId: selectedPricing.id,
        seats: 1,
        voucherCode: voucherResult?.valid ? voucherCode.trim() : "",
        product: "term",
      });
      setInvoice(inv);
      onInvoiceChanged?.();

      const totalAmt = inv.amount > 0 ? inv.amount : inv.price;
      if (totalAmt <= 0 || inv.status?.toLowerCase() === "paid") {
        setSuccessMsg("Koda Term Pro is now active on your account!");
        await onUpgraded();
        return;
      }

      if (!selectedMethod) {
        setError("Please select a payment method.");
        return;
      }
      const tx = await createPaymentTransaction(inv.id, selectedMethod);
      setPaymentTx(tx);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCheckStatus = useCallback(async () => {
    if (!invoice || successMsg) return;
    setChecking(true);
    setError("");
    try {
      const st = await checkPaymentStatus(invoice.id);
      if (st.isPaid || st.status?.toLowerCase() === "paid") {
        setSuccessMsg("Payment received! Koda Term Pro is now active.");
        onInvoiceChanged?.();
        await onUpgraded();
      } else if (st.status?.toLowerCase() === "expired" || st.status?.toLowerCase() === "cancelled") {
        setError(`Invoice status: ${st.status}.`);
        onInvoiceChanged?.();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setChecking(false);
    }
  }, [invoice, successMsg, onInvoiceChanged, onUpgraded]);

  useEffect(() => {
    if (!invoice || !paymentTx || successMsg) return;
    const timer = window.setInterval(() => {
      void handleCheckStatus();
    }, 6000);
    return () => window.clearInterval(timer);
  }, [invoice, paymentTx, successMsg, handleCheckStatus]);

  const handleCancel = async () => {
    if (!invoice) return;
    setBusy(true);
    setError("");
    try {
      await cancelInvoice(invoice.id);
      setInvoice(null);
      setPaymentTx(null);
      onInvoiceChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSelectPlanCard = (pr: PlanPricing) => {
    if (isTrialVoucher) {
      setPendingPricing(pr);
      return;
    }
    setSelectedPricing(pr);
  };

  const confirmSwitchPlan = () => {
    if (!pendingPricing) return;
    setVoucherResult(null);
    setVoucherCode("");
    setError("");
    setSelectedPricing(pendingPricing);
    setPendingPricing(null);
  };

  return (
    <div className="overlay" onMouseDown={onClose}>
      <div className="modal upg-modal" onMouseDown={(e) => e.stopPropagation()}>
        <div className="upg-head">
          <div>
            <h2>{isPro ? "Extend Koda Term Pro" : "Upgrade to Koda Term Pro"}</h2>
            <p className="muted">Choose a plan and complete your payment directly inside Koda Term.</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <Icon name="x" size={16} />
          </button>
        </div>

        {error && <div className="error-box">{error}</div>}
        {successMsg && <div className="ws-notice ws-notice-ok">{successMsg}</div>}

        {successMsg ? (
          <div className="upg-done">
            <Icon name="award" size={32} />
            <div className="strong">{successMsg}</div>
            <button type="button" className="btn primary" onClick={onClose}>Done</button>
          </div>
        ) : invoice && paymentTx ? (
          <div className="upg-payment-box">
            <div className="upg-pay-summary">
              <div>
                <div className="muted">Invoice ID</div>
                <code className="mono">{invoice.id}</code>
              </div>
              <div style={{ textAlign: "right" }}>
                <div className="muted">Total Payment</div>
                <strong className="mono">{formatIDR(Number(paymentTx.amount || grandTotal))}</strong>
              </div>
            </div>

            {paymentTx.vaNumber && (
              <div className="upg-va-card">
                <div className="muted">Virtual Account Number</div>
                <div className="upg-va-row">
                  <code className="mono upg-va-num">{paymentTx.vaNumber}</code>
                  <button type="button" className="btn sm" onClick={() => copyValue("va", paymentTx.vaNumber)}>
                    <Icon name="copy" size={12} /> {copiedKey === "va" ? "Copied" : "Copy"}
                  </button>
                </div>
              </div>
            )}

            {paymentTx.qrString && (
              <div className="upg-va-card">
                <div className="muted">QRIS Payload</div>
                <div className="upg-va-row">
                  <code className="mono" style={{ fontSize: 11, wordBreak: "break-all" }}>{paymentTx.qrString}</code>
                  <button type="button" className="btn sm" onClick={() => copyValue("qr", paymentTx.qrString)}>
                    <Icon name="copy" size={12} /> {copiedKey === "qr" ? "Copied" : "Copy"}
                  </button>
                </div>
              </div>
            )}

            <div className="upg-pay-actions">
              <button type="button" className="btn" disabled={busy} onClick={() => void handleCancel()}>
                Cancel Invoice
              </button>
              <div style={{ display: "flex", gap: 8 }}>
                {paymentTx.paymentUrl && (
                  <button
                    type="button"
                    className="btn"
                    onClick={() => void openDownloadURL("", paymentTx.paymentUrl)}
                  >
                    Open Payment Page
                  </button>
                )}
                <button
                  type="button"
                  className="btn primary"
                  disabled={checking}
                  onClick={() => void handleCheckStatus()}
                >
                  <Icon name="refresh" size={13} /> {checking ? "Checking..." : "Check Status"}
                </button>
              </div>
            </div>
          </div>
        ) : loadingPlans ? (
          <div className="upg-loading muted">Loading available plans...</div>
        ) : paidPlans.length === 0 ? (
          <div className="upg-loading muted">No subscription plans are currently available for Koda Term.</div>
        ) : (
          <div className="upg-body">
            {/* Plan & billing period selector */}
            {(() => {
              const freePlan = plans.find((p) => p.type?.toLowerCase() === "free") || null;
              const allOptions = paidPlans.flatMap((plan) => {
                const isBundle =
                  (plan.products && plan.products.length > 1) ||
                  plan.name?.toLowerCase().includes("all product") ||
                  plan.type?.toLowerCase() === "bundle";
                return plan.pricings.map((pr) => ({ plan, pr, isBundle }));
              });
              const proOpts = allOptions.filter((o) => !o.isBundle);
              const bundleOpts = allOptions.filter((o) => o.isBundle);
              const effectiveTab: "free" | "pro" | "all" = planTab;
              const visibleOpts = effectiveTab === "all" ? bundleOpts : proOpts;
              const handleSelectTab = (tab: "free" | "pro" | "all") => {
                setPlanTab(tab);
                if (tab === "free") return;
                const nextList = tab === "all" ? bundleOpts : proOpts;
                if (nextList.length > 0 && !nextList.some((o) => o.pr.id === selectedPricing?.id)) {
                  setSelectedPricing(nextList[0].pr);
                }
              };
              return (
                <>
                  <div className="upg-plan-tabs">
                    <button
                      type="button"
                      className={`upg-plan-tab ${effectiveTab === "free" ? "active" : ""}`}
                      onClick={() => handleSelectTab("free")}
                    >
                      Free
                    </button>
                    {proOpts.length > 0 && (
                      <button
                        type="button"
                        className={`upg-plan-tab ${effectiveTab === "pro" ? "active" : ""}`}
                        onClick={() => handleSelectTab("pro")}
                      >
                        Pro
                      </button>
                    )}
                    {bundleOpts.length > 0 && (
                      <button
                        type="button"
                        className={`upg-plan-tab ${effectiveTab === "all" ? "active" : ""}`}
                        onClick={() => handleSelectTab("all")}
                      >
                        All Products
                      </button>
                    )}
                  </div>
                  {effectiveTab === "free" ? (
                    <div className="upg-plan-card" style={{ gap: 10 }}>
                      <div className="upg-plan-top">
                        <span className="strong">{freePlan?.name || "Free"}</span>
                        <span className="upg-disc-badge">FREE</span>
                      </div>
                      <div className="upg-plan-price">
                        <span className="mono strong">Rp 0</span>
                      </div>
                      <ul className="upg-features">
                        {(freePlan?.features && freePlan.features.length > 0
                          ? freePlan.features
                          : [
                              "Unlimited local SSH hosts & workspaces",
                              "Built-in SFTP & keychain manager",
                              "Basic terminal themes & snippets",
                            ]
                        ).map((feat) => (
                          <li key={feat}>
                            <span className="upg-feat-dot" />
                            <span>{feat}</span>
                          </li>
                        ))}
                      </ul>
                      <button
                        type="button"
                        className="btn primary"
                        onClick={onClose}
                        style={{ marginTop: 4, width: "100%", justifyContent: "center" }}
                      >
                        {isPro ? "Close" : "Continue with Free"}
                      </button>
                    </div>
                  ) : (
                  <div className="upg-plans-grid">
                    {visibleOpts.map(({ plan, pr }) => {
                      const selected = !isTrialVoucher && selectedPricing?.id === pr.id;
                      const orig = Number(pr.originalPricePerSeat || 0);
                      const disc = Number(pr.discountedPricePerSeat || 0);
                      const pct = orig > disc && orig > 0
                        ? Math.round(pr.discountPercentage || ((orig - disc) / orig) * 100)
                        : 0;
                      return (
                        <button
                          key={pr.id}
                          type="button"
                          className={`upg-plan-card ${selected ? "active" : ""}`}
                          onClick={() => handleSelectPlanCard(pr)}
                        >
                          <div className="upg-plan-top">
                            <span className="strong">{plan.name} · {formatPeriod(pr.billingPeriod, pr.durationDays)}</span>
                            {pct > 0 && <span className="upg-disc-badge">-{pct}%</span>}
                          </div>
                          <div className="upg-plan-price">
                            <span className="mono strong">{formatIDR(disc)}</span>
                            {orig > disc && <span className="mono upg-orig-price">{formatIDR(orig)}</span>}
                          </div>
                          {pr.durationDays > 0 && (
                            <div className="muted" style={{ fontSize: 11 }}>{pr.durationDays} days access</div>
                          )}
                        </button>
                      );
                    })}
                  </div>
                  )}
                </>
              );
            })()}

            {planTab !== "free" && activePlan && activePlan.features?.length > 0 && (
              <ul className="upg-features">
                {activePlan.features.map((feat) => (
                  <li key={feat}>
                    <span className="upg-feat-dot" />
                    <span>{feat}</span>
                  </li>
                ))}
              </ul>
            )}

            {/* Voucher code */}
            {planTab !== "free" && (
            <>
            <div className="upg-voucher-row">
              <input
                type="text"
                placeholder="Voucher code (optional)"
                value={voucherCode}
                disabled={busy || Boolean(voucherResult?.valid)}
                onChange={(e) => setVoucherCode(e.target.value.toUpperCase())}
              />
              {voucherResult?.valid ? (
                <button
                  type="button"
                  className="btn"
                  style={{ color: "#f87171", borderColor: "rgba(248,113,113,0.4)" }}
                  onClick={() => {
                    setVoucherCode("");
                    setVoucherResult(null);
                    setError("");
                  }}
                >
                  Delete
                </button>
              ) : (
                <button
                  type="button"
                  className="btn"
                  disabled={busy || !voucherCode.trim() || !selectedPricing}
                  onClick={() => void handleApplyVoucher()}
                >
                  Apply
                </button>
              )}
            </div>
            {voucherResult?.valid && (
              <div className="ws-notice ws-notice-ok" style={{ marginTop: -4 }}>
                {isTrialVoucher ? (
                  <>
                    Voucher <b>{voucherResult.code}</b> applied — Free{" "}
                    <b>{trialDays > 0 ? `${trialDays} days` : "trial"}</b>
                  </>
                ) : (
                  <>
                    Voucher <b>{voucherResult.code}</b> applied (-{formatIDR(voucherDiscountAmount)})
                  </>
                )}
              </div>
            )}

            {/* Payment methods */}
            {selectedAmount > 0 && (
              <div className="field">
                <label>Payment method</label>
                {loadingMethods ? (
                  <div className="muted" style={{ fontSize: 12 }}>Loading payment methods...</div>
                ) : groupedMethods.length === 0 ? (
                  <div className="muted" style={{ fontSize: 12 }}>No payment methods available.</div>
                ) : (
                  <div className="upg-methods">
                    {groupedMethods.map((g) => (
                      <div key={g.label} className="upg-method-group">
                        <div className="upg-group-label">{g.label}</div>
                        <div className="upg-method-list">
                          {g.items.map((pm) => {
                            const active = selectedMethod === pm.paymentMethod;
                            const fee = Number(pm.totalFee || 0);
                            return (
                              <button
                                key={pm.paymentMethod}
                                type="button"
                                className={`upg-method-btn ${active ? "active" : ""}`}
                                onClick={() => setSelectedMethod(pm.paymentMethod)}
                              >
                                <span className="upg-method-main">
                                  {pm.paymentImage ? (
                                    <img
                                      src={pm.paymentImage}
                                      alt={pm.paymentName || pm.paymentMethod}
                                      className="upg-method-logo"
                                    />
                                  ) : (
                                    <span className="upg-method-logo-fallback">
                                      <Icon name="receipt" size={14} />
                                    </span>
                                  )}
                                  <span className="upg-method-name">{pm.paymentName || pm.paymentMethod}</span>
                                </span>
                                <span className="muted mono" style={{ fontSize: 11, flexShrink: 0 }}>
                                  {fee > 0 ? `+${formatIDR(fee)}` : "Free"}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
            </>
            )}

            {pendingPricing && (
              <div
                role="alertdialog"
                aria-modal="true"
                className="upg-payment-box"
                style={{
                  border: "1px solid rgba(245, 158, 11, 0.45)",
                  background: "rgba(245, 158, 11, 0.1)",
                  borderRadius: 10,
                  padding: "10px 12px",
                  gap: 8,
                }}
              >
                <div style={{ fontSize: 12.5, color: "#fcd34d" }}>
                  Selecting a plan will remove your applied voucher{" "}
                  <b>{voucherResult?.code || voucherCode.trim().toUpperCase()}</b>. Continue?
                </div>
                <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
                  <button type="button" className="btn sm" onClick={() => setPendingPricing(null)}>
                    Keep Voucher
                  </button>
                  <button type="button" className="btn sm primary" onClick={confirmSwitchPlan}>
                    Remove &amp; Select Plan
                  </button>
                </div>
              </div>
            )}

            {/* Summary & submit */}
            {isTrialVoucher ? (
              <div className="upg-summary">
                <div className="upg-sum-row total">
                  <span>Free Trial</span>
                  <span style={{ color: "#34d399" }}>
                    Free {trialDays > 0 ? `${trialDays} days` : "trial"}
                  </span>
                </div>
              </div>
            ) : (
              <div className="upg-summary">
                <div className="upg-sum-row">
                  <span className="muted">Subtotal</span>
                  <span className="mono">{formatIDR(hasDirectDiscount ? baseAmount : originalPrice || baseAmount)}</span>
                </div>
                {voucherDiscountAmount > 0 && (
                  <div className="upg-sum-row">
                    <span className="muted">Voucher discount</span>
                    <span className="mono" style={{ color: "#34d399" }}>-{formatIDR(voucherDiscountAmount)}</span>
                  </div>
                )}
                {paymentFee > 0 && (
                  <div className="upg-sum-row">
                    <span className="muted">Payment fee</span>
                    <span className="mono">{formatIDR(paymentFee)}</span>
                  </div>
                )}
                <div className="upg-sum-row total">
                  <span>Total</span>
                  <span className="mono">{formatIDR(grandTotal)}</span>
                </div>
              </div>
            )}

            <div className="footer">
              <button type="button" className="btn" onClick={onClose}>Cancel</button>
              <button
                type="button"
                className="btn primary"
                disabled={busy || !selectedPricing || (selectedAmount > 0 && !selectedMethod)}
                onClick={() => void handleCheckout()}
              >
                {busy
                  ? "Processing..."
                  : isTrialVoucher
                    ? "Activate Free Trial"
                    : selectedAmount <= 0
                      ? "Activate Plan"
                      : "Continue to Payment"}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
