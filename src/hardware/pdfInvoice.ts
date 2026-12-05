import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { SaleRecord, ShopSettings } from '../types/pos';

export function exportSalePdfInvoice(sale: SaleRecord, shop: ShopSettings): void {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });

  doc.setFontSize(18);
  doc.setTextColor(15, 23, 42);
  doc.text(shop.name, 14, 18);

  doc.setFontSize(10);
  doc.setTextColor(71, 85, 105);
  if (shop.address) doc.text(shop.address, 14, 24);
  if (shop.phone) doc.text(`Phone: ${shop.phone}`, 14, 29);

  doc.setFontSize(12);
  doc.setTextColor(5, 150, 105);
  doc.text(`INVOICE ${sale.invoice_no}`, 196, 18, { align: 'right' });

  doc.setFontSize(9.5);
  doc.setTextColor(71, 85, 105);
  doc.text(`Date: ${new Date(sale.created_at).toLocaleString()}`, 196, 24, { align: 'right' });
  doc.text(`Customer: ${sale.customer_name || 'Walk-in Customer'}`, 196, 29, { align: 'right' });
  doc.text(`Tier: ${sale.price_tier.toUpperCase()} | Payment: ${sale.payment_method.toUpperCase()}`, 196, 34, {
    align: 'right',
  });

  const rows = (sale.items || []).map((item, idx) => [
    String(idx + 1),
    item.product_name,
    `${item.quantity} ${item.unit}`,
    `BDT ${item.unit_price.toFixed(2)}`,
    `BDT ${item.discount_amount.toFixed(2)}`,
    `BDT ${item.total_price.toFixed(2)}`,
  ]);

  autoTable(doc, {
    startY: 42,
    head: [['#', 'Item Description', 'Qty & Unit', 'Unit Price', 'Discount', 'Line Total']],
    body: rows,
    styles: { fontSize: 9, cellPadding: 3 },
    headStyles: { fillColor: [15, 23, 42], textColor: 255 },
    columnStyles: {
      0: { halign: 'center', cellWidth: 10 },
      2: { halign: 'right' },
      3: { halign: 'right' },
      4: { halign: 'right' },
      5: { halign: 'right' },
    },
  });

  const finalY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || 120;
  const rightX = 196;
  let y = finalY + 10;

  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42);
  doc.text(`Subtotal: BDT ${sale.subtotal.toFixed(2)}`, rightX, y, { align: 'right' });
  y += 6;
  if (sale.discount_amount > 0) {
    doc.text(`Order Discount: -BDT ${sale.discount_amount.toFixed(2)}`, rightX, y, { align: 'right' });
    y += 6;
  }
  if (sale.tax_amount > 0) {
    doc.text(`Tax/VAT: BDT ${sale.tax_amount.toFixed(2)}`, rightX, y, { align: 'right' });
    y += 6;
  }
  doc.setFontSize(12);
  doc.text(`Grand Total: BDT ${sale.total_amount.toFixed(2)}`, rightX, y, { align: 'right' });
  y += 6;
  doc.setFontSize(10);
  doc.text(`Paid: BDT ${sale.paid_amount.toFixed(2)}  |  Due: BDT ${sale.due_amount.toFixed(2)}`, rightX, y, {
    align: 'right',
  });

  doc.setFontSize(9);
  doc.setTextColor(100, 116, 139);
  doc.text(shop.receipt_footer || 'Thank you for shopping with us!', 14, y + 14);

  doc.save(`${sale.invoice_no}.pdf`);
}
