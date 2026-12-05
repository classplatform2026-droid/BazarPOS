import React, { useEffect, useState } from 'react';
import { AlertTriangle, ArrowUpRight, FileText, Printer, ShoppingBag } from 'lucide-react';
import { getDashboardSummary, getSaleById, listSales } from '../db/posRepository';
import { exportSalePdfInvoice } from '../hardware/pdfInvoice';
import { printThermalReceipt } from '../hardware/thermalPrinter';
import { formatBDT, formatUnitLabel, t } from '../i18n/translations';
import { Language, NavSection, Product, ProductBatch, SaleRecord, ShopSettings } from '../types/pos';

interface DashboardModuleProps {
  lang: Language;
  shop: ShopSettings;
  onNavigate: (sec: NavSection) => void;
  refreshTick: number;
}

export const DashboardModule: React.FC<DashboardModuleProps> = ({ lang, shop, onNavigate, refreshTick }) => {
  const [summary, setSummary] = useState<{
    todaySalesCount: number;
    todayRevenue: number;
    todayDue: number;
    todayGrossProfit: number;
    todayExpenses: number;
    totalCustomerDue: number;
    lowStockProducts: Product[];
    expiringBatches: ProductBatch[];
    last7Days: { date: string; sales: number; expenses: number }[];
  } | null>(null);
  const [recentSales, setRecentSales] = useState<SaleRecord[]>([]);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const load = async () => {
      const [sum, sales] = await Promise.all([getDashboardSummary(), listSales(6)]);
      if (active) {
        setSummary(sum);
        setRecentSales(sales);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [refreshTick]);

  const handlePrint = async (saleId: string) => {
    const full = await getSaleById(saleId);
    if (!full) return;
    const res = await printThermalReceipt(full, shop);
    setToast(res.message);
    setTimeout(() => setToast(null), 3000);
  };

  const handlePdf = async (saleId: string) => {
    const full = await getSaleById(saleId);
    if (!full) return;
    exportSalePdfInvoice(full, shop);
  };

  if (!summary) {
    return <div className="h-24 animate-pulse rounded-xl border border-neutral-200 bg-white" />;
  }

  const maxChartVal = Math.max(1000, ...summary.last7Days.map((d) => Math.max(d.sales, d.expenses)));

  return (
    <div className="space-y-7">
      {toast && (
        <div className="rounded-lg border border-neutral-200 bg-white px-4 py-2.5 text-xs font-medium text-neutral-800">
          {toast}
        </div>
      )}

      {/* Calm 3-Column Overview Strip */}
      <div className="grid grid-cols-1 divide-y divide-neutral-200 overflow-hidden rounded-xl border border-neutral-200 bg-white md:grid-cols-3 md:divide-x md:divide-y-0">
        <div className="p-6">
          <div className="text-xs font-medium text-neutral-500">{t('todayRevenue', lang)}</div>
          <div className="mt-2 font-mono text-3xl font-semibold tracking-tight tabular-nums text-neutral-950">
            {formatBDT(summary.todayRevenue)}
          </div>
          <div className="mt-1.5 text-xs text-neutral-400 tabular-nums">
            {summary.todaySalesCount} {lang === 'bn' ? 'টি বিল' : 'invoices today'}
          </div>
        </div>

        <div className="p-6">
          <div className="text-xs font-medium text-neutral-500">{t('todayProfit', lang)}</div>
          <div className="mt-2 font-mono text-3xl font-semibold tracking-tight tabular-nums text-emerald-700">
            {formatBDT(summary.todayGrossProfit)}
          </div>
          <div className="mt-1.5 text-xs text-neutral-400 tabular-nums">
            {t('todayExpenses', lang)}: {formatBDT(summary.todayExpenses)}
          </div>
        </div>

        <div className="p-6">
          <div className="text-xs font-medium text-neutral-500">{t('totalDue', lang)}</div>
          <div className="mt-2 font-mono text-3xl font-semibold tracking-tight tabular-nums text-amber-700">
            {formatBDT(summary.totalCustomerDue)}
          </div>
          <button
            type="button"
            onClick={() => onNavigate('customers')}
            className="mt-1.5 inline-flex items-center gap-1 text-xs font-medium text-neutral-600 hover:text-neutral-950"
          >
            {lang === 'bn' ? 'বাকি আদায় করুন' : 'Collect due'}
            <ArrowUpRight className="h-3 w-3" />
          </button>
        </div>
      </div>

      {/* 7-Day Trend + Simple Stock Alerts */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="rounded-xl border border-neutral-200 bg-white p-6 lg:col-span-2">
          <div className="mb-6 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-neutral-950">
                {lang === 'bn' ? 'গত ৭ দিনের বিক্রি' : '7-Day Sales Overview'}
              </h2>
              <p className="mt-0.5 text-xs text-neutral-400">
                {lang === 'bn' ? 'প্রতিদিনের মোট বিক্রয় (BDT)' : 'Daily sales vs operating expenses'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('pos')}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-700 px-4 text-xs font-semibold text-white transition-colors hover:bg-emerald-800"
            >
              <ShoppingBag className="h-3.5 w-3.5" />
              {lang === 'bn' ? 'নতুন বিল' : 'New Sale'}
            </button>
          </div>

          <div className="grid grid-cols-7 items-end gap-3 border-b border-neutral-100 pb-3 pt-2" style={{ height: '170px' }}>
            {summary.last7Days.map((day) => {
              const salesH = Math.max(4, Math.round((day.sales / maxChartVal) * 120));
              const expH = Math.max(2, Math.round((day.expenses / maxChartVal) * 120));
              return (
                <div key={day.date} className="flex flex-col items-center justify-end gap-2">
                  <div className="flex w-full items-end justify-center gap-1">
                    <div
                      title={`Sales: ${formatBDT(day.sales)}`}
                      className="w-3 rounded-t-xs bg-neutral-900 sm:w-4"
                      style={{ height: `${salesH}px` }}
                    />
                    <div
                      title={`Expense: ${formatBDT(day.expenses)}`}
                      className="w-2 rounded-t-xs bg-neutral-200 sm:w-3"
                      style={{ height: `${expH}px` }}
                    />
                  </div>
                  <span className="font-mono text-[11px] tabular-nums text-neutral-400">{day.date}</span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Clean Actionable Alerts */}
        <div className="rounded-xl border border-neutral-200 bg-white p-6">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-neutral-950">{t('lowStockAlert', lang)}</h2>
            <button
              type="button"
              onClick={() => onNavigate('inventory')}
              className="text-xs text-neutral-500 hover:text-neutral-950"
            >
              View all
            </button>
          </div>

          <div className="mt-4 divide-y divide-neutral-100">
            {summary.lowStockProducts.length === 0 ? (
              <p className="py-4 text-xs text-neutral-400">All stock levels look good.</p>
            ) : (
              summary.lowStockProducts.slice(0, 5).map((p) => (
                <div key={p.id} className="flex items-center justify-between py-2.5 text-xs">
                  <span className="truncate pr-3 font-medium text-neutral-800">
                    {lang === 'bn' && p.name_bn ? p.name_bn : p.name}
                  </span>
                  <span className="inline-flex shrink-0 items-center gap-1 font-mono font-medium tabular-nums text-red-600">
                    <AlertTriangle className="h-3 w-3" />
                    {p.current_stock} {formatUnitLabel(p.base_unit, lang)}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Simplified Recent Bills */}
      <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white">
        <div className="flex items-center justify-between border-b border-neutral-100 px-6 py-3.5">
          <h2 className="text-sm font-semibold text-neutral-950">
            {lang === 'bn' ? 'সাম্প্রতিক বিল' : 'Recent Bills'}
          </h2>
          <button
            type="button"
            onClick={() => onNavigate('reports')}
            className="text-xs font-medium text-neutral-500 hover:text-neutral-950"
          >
            {lang === 'bn' ? 'রিপোর্ট দেখুন' : 'Reports'}
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <tbody className="divide-y divide-neutral-100 text-[13px]">
              {recentSales.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-6 py-8 text-center text-xs text-neutral-400">
                    No bills yet today.
                  </td>
                </tr>
              ) : (
                recentSales.map((s) => (
                  <tr key={s.id} className="hover:bg-neutral-50/60">
                    <td className="px-6 py-3 font-mono text-xs font-medium text-neutral-900">{s.invoice_no}</td>
                    <td className="px-4 py-3 text-neutral-600">
                      {s.customer_name || 'Walk-in'} · {s.payment_method}
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums text-neutral-950">
                      {formatBDT(s.total_amount)}
                    </td>
                    <td className="px-6 py-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handlePrint(s.id)}
                          className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-neutral-200 text-neutral-600 hover:bg-neutral-100"
                          title="Print Thermal Receipt"
                        >
                          <Printer className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handlePdf(s.id)}
                          className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-neutral-200 text-neutral-600 hover:bg-neutral-100"
                          title="Download PDF"
                        >
                          <FileText className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
