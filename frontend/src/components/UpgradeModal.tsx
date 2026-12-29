import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Button,
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../../../core/ui";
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
import { useI18n } from "../i18n";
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
  const { t } = useI18n();
  const formatPeriodLabel = (period?: string, days?: number): string => {
    if (!period) return days ? t("upg.period.days", { days }) : t("inv.col.plan");
    const lower = period.toLowerCase();
    if (lower === "monthly") return t("upg.period.monthly");
    if (lower === "yearly" || lower === "annual") return t("upg.period.yearly");
    if (lower === "quarterly") return t("upg.period.quarterly");
    return formatPeriod(period, days);
  };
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
        setError(res.message || t("upg.invalidVoucher"));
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
        setSuccessMsg(t("upg.activeMsg"));
        await onUpgraded();
        return;
      }

      if (!selectedMethod) {
        setError(t("upg.selectMethodError"));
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
        setSuccessMsg(t("upg.paidMsg"));
        onInvoiceChanged?.();
        await onUpgraded();
      } else if (st.status?.toLowerCase() === "expired" || st.status?.toLowerCase() === "cancelled") {
        setError(t("upg.invoiceStatus", { status: st.status }));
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
    <Dialog open onClose={onClose} className="max-w-[600px]" ariaLabel={isPro ? t("upg.extendTitle") : t("upg.upgradeTitle")}>
      <DialogHeader>
        <div>
          <DialogTitle>{isPro ? t("upg.extendTitle") : t("upg.upgradeTitle")}</DialogTitle>
          <DialogDescription>{t("upg.subtitle")}</DialogDescription>
        </div>
        <Button variant="ghost" size="icon" onClick={onClose} aria-label={t("common.close")}>
          <Icon name="x" size={16} />
        </Button>
      </DialogHeader>

      <DialogBody className="flex flex-col gap-3.5">
        {error && <div className="rounded-lg border border-destructive/30 bg-destructive/10 text-destructive px-2.5 py-2 mb-2.5">{error}</div>}
        {successMsg && <div className="rounded-lg px-3.5 py-2.5 text-xs border border-success/35 bg-success/12 text-success">{successMsg}</div>}

        {successMsg ? (
          <div className="flex flex-col items-center gap-3 py-6 px-3 text-success text-center">
            <Icon name="award" size={32} />
            <div className="font-semibold">{successMsg}</div>
            <Button onClick={onClose}>{t("common.done")}</Button>
          </div>
        ) : invoice && paymentTx ? (
          <div className="flex flex-col gap-3">
            <div className="flex justify-between items-center p-3 border border-border rounded-lg bg-background">
              <div>
                <div className="text-muted-foreground">{t("inv.col.id")}</div>
                <code className="font-mono">{invoice.id}</code>
              </div>
              <div className="text-right">
                <div className="text-muted-foreground">{t("upg.totalPayment")}</div>
                <strong className="font-mono">{formatIDR(Number(paymentTx.amount || grandTotal))}</strong>
              </div>
            </div>

            {paymentTx.vaNumber && (
              <div className="p-3 border border-border rounded-lg bg-background flex flex-col gap-1.5">
                <div className="text-muted-foreground">{t("upg.vaNumber")}</div>
                <div className="flex justify-between items-center gap-2.5">
                  <code className="font-mono text-lg font-bold tracking-[0.04em]">{paymentTx.vaNumber}</code>
                  <Button variant="secondary" size="sm" onClick={() => copyValue("va", paymentTx.vaNumber)}>
                    <Icon name="copy" size={12} /> {copiedKey === "va" ? t("common.copied") : t("common.copy")}
                  </Button>
                </div>
              </div>
            )}

            {paymentTx.qrString && (
              <div className="p-3 border border-border rounded-lg bg-background flex flex-col gap-1.5">
                <div className="text-muted-foreground">{t("upg.qrisPayload")}</div>
                <div className="flex justify-between items-center gap-2.5">
                  <code className="font-mono text-label break-all">{paymentTx.qrString}</code>
                  <Button variant="secondary" size="sm" onClick={() => copyValue("qr", paymentTx.qrString)}>
                    <Icon name="copy" size={12} /> {copiedKey === "qr" ? t("common.copied") : t("common.copy")}
                  </Button>
                </div>
              </div>
            )}

            <div className="flex justify-between items-center gap-2.5 mt-1">
              <Button variant="secondary" disabled={busy} onClick={() => void handleCancel()}>
                {t("upg.cancelInvoice")}
              </Button>
              <div className="flex gap-2">
                {paymentTx.paymentUrl && (
                  <Button variant="secondary" onClick={() => void openDownloadURL("", paymentTx.paymentUrl)}>
                    {t("upg.openPaymentPage")}
                  </Button>
                )}
                <Button disabled={checking} onClick={() => void handleCheckStatus()}>
                  <Icon name="refresh" size={13} /> {checking ? t("settings.about.checking") : t("upg.checkStatus")}
                </Button>
              </div>
            </div>
          </div>
        ) : loadingPlans ? (
          <div className="py-9 px-3 text-center text-muted-foreground">{t("upg.loadingPlans")}</div>
        ) : paidPlans.length === 0 ? (
          <div className="py-9 px-3 text-center text-muted-foreground">{t("upg.noPlans")}</div>
        ) : (
          <div className="flex flex-col gap-3.5">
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
                  <div className="inline-flex gap-1 p-1 rounded-[10px] border border-border bg-background self-start">
                    <button
                      type="button"
                      className={`border rounded-[7px] py-1.25 px-3.5 text-xs font-semibold cursor-pointer transition-colors ${
                        effectiveTab === "free"
                          ? "bg-primary/14 text-primary border-primary"
                          : "bg-transparent border-transparent text-muted-foreground hover:text-foreground"
                      }`}
                      onClick={() => handleSelectTab("free")}
                    >
                      {t("upg.tabFree")}
                    </button>
                    {proOpts.length > 0 && (
                      <button
                        type="button"
                        className={`border rounded-[7px] py-1.25 px-3.5 text-xs font-semibold cursor-pointer transition-colors ${
                          effectiveTab === "pro"
                            ? "bg-primary/14 text-primary border-primary"
                            : "bg-transparent border-transparent text-muted-foreground hover:text-foreground"
                        }`}
                        onClick={() => handleSelectTab("pro")}
                      >
                        {t("upg.tabPro")}
                      </button>
                    )}
                    {bundleOpts.length > 0 && (
                      <button
                        type="button"
                        className={`border rounded-[7px] py-1.25 px-3.5 text-xs font-semibold cursor-pointer transition-colors ${
                          effectiveTab === "all"
                            ? "bg-primary/14 text-primary border-primary"
                            : "bg-transparent border-transparent text-muted-foreground hover:text-foreground"
                        }`}
                        onClick={() => handleSelectTab("all")}
                      >
                        {t("upg.tabAll")}
                      </button>
                    )}
                  </div>
                  {effectiveTab === "free" ? (
                    <div className="text-left bg-background border border-border rounded-[10px] py-3 px-3.5 flex flex-col gap-2.5">
                      <div className="flex justify-between items-center gap-2">
                        <span className="font-semibold">{freePlan?.name || t("upg.tabFree")}</span>
                        <span className="text-2xs font-bold py-0.5 px-1.5 rounded-full bg-success/16 text-success">
                          {t("settings.users.planFree")}
                        </span>
                      </div>
                      <div className="flex items-baseline gap-2 text-lg">
                        <span className="font-mono font-semibold">Rp 0</span>
                      </div>
                      <ul className="list-none m-0 py-2.5 px-3 border border-border rounded-lg bg-surface grid grid-cols-[repeat(auto-fit,minmax(210px,1fr))] gap-x-3 gap-y-1.5 text-xs text-muted-foreground">
                        {(freePlan?.features && freePlan.features.length > 0
                          ? freePlan.features
                          : [
                              t("upg.defaultFreeFeat1"),
                              t("upg.defaultFreeFeat2"),
                              t("upg.defaultFreeFeat3"),
                            ]
                        ).map((feat) => (
                          <li key={feat} className="flex items-center gap-2">
                            <span className="size-1.5 rounded-full bg-primary shrink-0" />
                            <span>{feat}</span>
                          </li>
                        ))}
                      </ul>
                      <Button className="mt-1 w-full" onClick={onClose}>
                        {isPro ? t("common.close") : t("upg.continueFree")}
                      </Button>
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 gap-2.5">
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
                            className={`text-left border rounded-[10px] py-3 px-3.5 flex flex-col gap-1.5 transition-colors cursor-pointer ${
                              selected
                                ? "border-primary bg-primary/14"
                                : "bg-background border-border hover:border-primary"
                            }`}
                            onClick={() => handleSelectPlanCard(pr)}
                          >
                            <div className="flex justify-between items-center gap-2">
                              <span className="font-semibold">{plan.name} · {formatPeriodLabel(pr.billingPeriod, pr.durationDays)}</span>
                              {pct > 0 && (
                                <span className="text-2xs font-bold py-0.5 px-1.5 rounded-full bg-success/16 text-success">
                                  -{pct}%
                                </span>
                              )}
                            </div>
                            <div className="flex items-baseline gap-2 text-lg">
                              <span className="font-mono font-semibold">{formatIDR(disc)}</span>
                              {orig > disc && <span className="font-mono text-xs text-muted-foreground line-through">{formatIDR(orig)}</span>}
                            </div>
                            {pr.durationDays > 0 && (
                              <div className="text-muted-foreground text-label">{t("upg.daysAccess", { days: pr.durationDays })}</div>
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
              <ul className="list-none m-0 py-2.5 px-3 border border-border rounded-lg bg-background grid grid-cols-[repeat(auto-fit,minmax(210px,1fr))] gap-x-3 gap-y-1.5 text-xs text-muted-foreground">
                {activePlan.features.map((feat) => (
                  <li key={feat} className="flex items-center gap-2">
                    <span className="size-1.5 rounded-full bg-primary shrink-0" />
                    <span>{feat}</span>
                  </li>
                ))}
              </ul>
            )}

            {planTab !== "free" && (
              <>
                <div className="flex gap-2">
                  <input
                    className="flex-1"
                    type="text"
                    placeholder={t("upg.voucherPlaceholder")}
                    value={voucherCode}
                    disabled={busy || Boolean(voucherResult?.valid)}
                    onChange={(e) => setVoucherCode(e.target.value.toUpperCase())}
                  />
                  {voucherResult?.valid ? (
                    <Button
                      variant="outline"
                      className="text-destructive border-destructive/40"
                      onClick={() => {
                        setVoucherCode("");
                        setVoucherResult(null);
                        setError("");
                      }}
                    >
                      {t("common.delete")}
                    </Button>
                  ) : (
                    <Button
                      variant="secondary"
                      disabled={busy || !voucherCode.trim() || !selectedPricing}
                      onClick={() => void handleApplyVoucher()}
                    >
                      {t("common.apply")}
                    </Button>
                  )}
                </div>
                {voucherResult?.valid && (
                  <div className="rounded-lg px-3.5 py-2.5 text-xs border border-success/35 bg-success/12 text-success -mt-1">
                    {isTrialVoucher
                      ? t("upg.voucherTrialApplied", {
                          code: voucherResult.code,
                          trial: trialDays > 0 ? t("upg.period.days", { days: trialDays }) : t("upg.freeTrialShort").toLowerCase(),
                        })
                      : t("upg.voucherDiscountApplied", {
                          code: voucherResult.code,
                          amount: formatIDR(voucherDiscountAmount),
                        })}
                  </div>
                )}

                {selectedAmount > 0 && (
                  <div className="flex flex-col gap-1.5">
                    <label className="text-label text-muted-foreground">{t("upg.paymentMethod")}</label>
                    {loadingMethods ? (
                      <div className="text-muted-foreground text-xs">{t("upg.loadingMethods")}</div>
                    ) : groupedMethods.length === 0 ? (
                      <div className="text-muted-foreground text-xs">{t("upg.noMethods")}</div>
                    ) : (
                      <div className="flex flex-col gap-2.5 max-h-45 overflow-y-auto pr-1">
                        {groupedMethods.map((g) => (
                          <div key={g.label}>
                            <div className="text-label font-semibold text-muted-foreground uppercase tracking-[0.04em] mb-1.5">{g.label}</div>
                            <div className="grid grid-cols-[repeat(auto-fit,minmax(170px,1fr))] gap-1.5">
                              {g.items.map((pm) => {
                                const active = selectedMethod === pm.paymentMethod;
                                const fee = Number(pm.totalFee || 0);
                                return (
                                  <button
                                    key={pm.paymentMethod}
                                    type="button"
                                    className={`flex justify-between items-center gap-2 border rounded-lg py-2 px-2.5 text-xs cursor-pointer transition-colors ${
                                      active
                                        ? "border-primary bg-primary/14 text-foreground"
                                        : "bg-background border-border hover:border-primary"
                                    }`}
                                    onClick={() => setSelectedMethod(pm.paymentMethod)}
                                  >
                                    <span className="flex items-center gap-2 min-w-0">
                                      {pm.paymentImage ? (
                                        <img
                                          src={pm.paymentImage}
                                          alt={pm.paymentName || pm.paymentMethod}
                                          className="h-5 w-9 object-contain bg-white rounded p-0.5 shrink-0"
                                        />
                                      ) : (
                                        <span className="inline-flex items-center justify-center h-5 w-6 text-primary shrink-0">
                                          <Icon name="receipt" size={14} />
                                        </span>
                                      )}
                                      <span className="truncate">{pm.paymentName || pm.paymentMethod}</span>
                                    </span>
                                    <span className="text-muted-foreground font-mono text-label shrink-0">
                                      {fee > 0 ? `+${formatIDR(fee)}` : t("common.free")}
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
                className="flex flex-col gap-2 rounded-[10px] border border-warning/45 bg-warning/10 py-2.5 px-3"
              >
                <div className="text-xs text-warning">
                  {t("upg.switchPlanWarning", { code: voucherResult?.code || voucherCode.trim().toUpperCase() })}
                </div>
                <div className="flex justify-end gap-2">
                  <Button variant="secondary" size="sm" onClick={() => setPendingPricing(null)}>
                    {t("upg.keepVoucher")}
                  </Button>
                  <Button size="sm" onClick={confirmSwitchPlan}>
                    {t("upg.removeSelectPlan")}
                  </Button>
                </div>
              </div>
            )}

            {isTrialVoucher ? (
              <div className="border-t border-border pt-2.5 flex flex-col gap-1.5 text-xs">
                <div className="flex justify-between items-center font-bold text-sm pt-1.5 border-t border-dashed border-border">
                  <span>{t("upg.freeTrial")}</span>
                  <span className="text-success">
                    {trialDays > 0 ? t("upg.freeDays", { days: trialDays }) : t("upg.freeTrialShort")}
                  </span>
                </div>
              </div>
            ) : (
              <div className="border-t border-border pt-2.5 flex flex-col gap-1.5 text-xs">
                <div className="flex justify-between items-center">
                  <span className="text-muted-foreground">{t("upg.subtotal")}</span>
                  <span className="font-mono">{formatIDR(hasDirectDiscount ? baseAmount : originalPrice || baseAmount)}</span>
                </div>
                {voucherDiscountAmount > 0 && (
                  <div className="flex justify-between items-center">
                    <span className="text-muted-foreground">{t("upg.voucherDiscount")}</span>
                    <span className="font-mono text-success">-{formatIDR(voucherDiscountAmount)}</span>
                  </div>
                )}
                {paymentFee > 0 && (
                  <div className="flex justify-between items-center">
                    <span className="text-muted-foreground">{t("upg.paymentFee")}</span>
                    <span className="font-mono">{formatIDR(paymentFee)}</span>
                  </div>
                )}
                <div className="flex justify-between items-center font-bold text-sm pt-1.5 border-t border-dashed border-border">
                  <span>{t("upg.total")}</span>
                  <span className="font-mono">{formatIDR(grandTotal)}</span>
                </div>
              </div>
            )}
          </div>
        )}
      </DialogBody>

      {!successMsg && !(invoice && paymentTx) && !loadingPlans && paidPlans.length > 0 && (
        <DialogFooter>
          <Button variant="secondary" onClick={onClose}>{t("common.cancel")}</Button>
          <Button
            disabled={busy || !selectedPricing || (selectedAmount > 0 && !selectedMethod)}
            onClick={() => void handleCheckout()}
          >
            {busy
              ? t("common.processing")
              : isTrialVoucher
                ? t("upg.activateFreeTrial")
                : selectedAmount <= 0
                  ? t("upg.activatePlan")
                  : t("upg.continuePayment")}
          </Button>
        </DialogFooter>
      )}
    </Dialog>
  );
}
