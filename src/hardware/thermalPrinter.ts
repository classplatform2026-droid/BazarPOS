import { SaleRecord, ShopSettings } from '../types/pos';

// Standard ESC/POS command builder for 58mm (32 chars/line) and 80mm (48 chars/line) thermal printers
const ESC = 0x1b;
const GS = 0x1d;
const LF = 0x0a;

function encodeAscii(text: string): number[] {
  const bytes: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    bytes.push(code < 128 ? code : 0x3f);
  }
  return bytes;
}

function padLine(left: string, right: string, width: number): string {
  const maxLeft = Math.max(1, width - right.length - 1);
  const cleanLeft = left.length > maxLeft ? left.slice(0, maxLeft) : left;
  const spaces = Math.max(1, width - cleanLeft.length - right.length);
  return `${cleanLeft}${' '.repeat(spaces)}${right}`;
}

export function buildEscPosReceiptBytes(sale: SaleRecord, shop: ShopSettings): number[] {
  const width = shop.thermal_width === '58mm' ? 32 : 48;
  const sep = '-'.repeat(width);
  const bytes: number[] = [];

  const pushText = (line: string) => {
    bytes.push(...encodeAscii(line), LF);
  };

  // Initialize printer
  bytes.push(ESC, 0x40);
  // Center align + double height header
  bytes.push(ESC, 0x61, 0x01);
  bytes.push(ESC, 0x21, 0x10);
  pushText(shop.name);
  bytes.push(ESC, 0x21, 0x00);
  if (shop.address) pushText(shop.address.slice(0, width));
  if (shop.phone) pushText(`Tel: ${shop.phone}`);
  pushText(sep);

  // Left align invoice meta
  bytes.push(ESC, 0x61, 0x00);
  pushText(padLine(`Inv: ${sale.invoice_no}`, new Date(sale.created_at).toLocaleDateString(), width));
  pushText(padLine(`Tier: ${sale.price_tier.toUpperCase()}`, `Pay: ${sale.payment_method.toUpperCase()}`, width));
  if (sale.customer_name) pushText(`Cust: ${sale.customer_name}`);
  pushText(sep);

  for (const item of sale.items || []) {
    pushText(item.product_name.slice(0, width));
    const qtyExpr = `${item.quantity} ${item.unit} x ${item.unit_price.toFixed(2)}`;
    const totalExpr = `Tk ${item.total_price.toFixed(2)}`;
    pushText(padLine(`  ${qtyExpr}`, totalExpr, width));
  }

  pushText(sep);
  pushText(padLine('Subtotal', `Tk ${sale.subtotal.toFixed(2)}`, width));
  if (sale.discount_amount > 0) {
    pushText(padLine('Discount', `-Tk ${sale.discount_amount.toFixed(2)}`, width));
  }
  if (sale.tax_amount > 0) {
    pushText(padLine('VAT/Tax', `Tk ${sale.tax_amount.toFixed(2)}`, width));
  }
  bytes.push(ESC, 0x45, 0x01); // Bold on
  pushText(padLine('TOTAL', `Tk ${sale.total_amount.toFixed(2)}`, width));
  bytes.push(ESC, 0x45, 0x00); // Bold off
  pushText(padLine('Paid', `Tk ${sale.paid_amount.toFixed(2)}`, width));
  if (sale.due_amount > 0) {
    pushText(padLine('Due', `Tk ${sale.due_amount.toFixed(2)}`, width));
  }
  if (sale.change_amount > 0) {
    pushText(padLine('Change', `Tk ${sale.change_amount.toFixed(2)}`, width));
  }
  pushText(sep);

  // Footer centered
  bytes.push(ESC, 0x61, 0x01);
  pushText(shop.receipt_footer || 'Thank you!');
  bytes.push(LF, LF, LF);
  // Partial cut
  bytes.push(GS, 0x56, 0x01);

  return bytes;
}

export async function printThermalReceipt(
  sale: SaleRecord,
  shop: ShopSettings
): Promise<{ mode: 'electron' | 'bluetooth' | 'serial' | 'browser'; message: string }> {
  const escPosBytes = buildEscPosReceiptBytes(sale, shop);

  // 1. Electron Windows native USB/Spooler printer
  const win = window as unknown as {
    electronPOS?: {
      printEscPosRaw?: (bytes: number[]) => Promise<{ ok: boolean }>;
      kickCashDrawer?: () => Promise<{ ok: boolean }>;
    };
  };
  if (win.electronPOS?.printEscPosRaw) {
    await win.electronPOS.printEscPosRaw(escPosBytes);
    return { mode: 'electron', message: `Sent ${escPosBytes.length} ESC/POS bytes to Windows printer` };
  }

  // 2. Web Serial USB Thermal Printer (Chrome/Edge Desktop & Android OTG)
  const nav = navigator as unknown as {
    serial?: {
      getPorts: () => Promise<Array<{ writable: WritableStream<Uint8Array> | null; open: (o: { baudRate: number }) => Promise<void> }>>;
    };
  };
  if (nav.serial) {
    try {
      const ports = await nav.serial.getPorts();
      if (ports.length > 0) {
        const port = ports[0];
        if (!port.writable) await port.open({ baudRate: 9600 });
        if (port.writable) {
          const writer = port.writable.getWriter();
          await writer.write(new Uint8Array(escPosBytes));
          writer.releaseLock();
          return { mode: 'serial', message: 'Printed directly via USB Serial ESC/POS' };
        }
      }
    } catch {
      // Fallback to browser thermal layout
    }
  }

  // 3. Browser / Android WebView printable thermal iframe
  const widthCss = shop.thermal_width === '58mm' ? '58mm' : '80mm';
  const html = `<!doctype html>
  <html>
    <head>
      <meta charset="utf-8" />
      <title>${escapeHtml(sale.invoice_no)}</title>
      <style>
        @page { size: ${widthCss} auto; margin: 2mm; }
        body { font-family: 'JetBrains Mono', monospace; width: ${widthCss}; margin: 0 auto; font-size: 11px; color: #000; }
        .center { text-align: center; }
        .bold { font-weight: 700; }
        .line { border-top: 1px dashed #000; margin: 6px 0; }
        .row { display: flex; justify-content: space-between; gap: 6px; }
        .item { margin-bottom: 4px; }
      </style>
    </head>
    <body>
      <div class="center bold" style="font-size: 14px;">${escapeHtml(shop.name)}</div>
      ${shop.name_bn ? `<div class="center">${escapeHtml(shop.name_bn)}</div>` : ''}
      <div class="center">${escapeHtml(shop.address)}</div>
      <div class="center">${escapeHtml(shop.phone)}</div>
      <div class="line"></div>
      <div class="row"><span>Inv: ${escapeHtml(sale.invoice_no)}</span><span>${new Date(sale.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span></div>
      <div class="row"><span>Tier: ${escapeHtml(sale.price_tier)}</span><span>Pay: ${escapeHtml(sale.payment_method)}</span></div>
      ${sale.customer_name ? `<div>Cust: ${escapeHtml(sale.customer_name)}</div>` : ''}
      <div class="line"></div>
      ${(sale.items || [])
        .map(
          (i) => `<div class="item">
            <div>${escapeHtml(i.product_name)}</div>
            <div class="row"><span>${i.quantity} ${escapeHtml(i.unit)} x ৳${i.unit_price.toFixed(2)}</span><span>৳${i.total_price.toFixed(2)}</span></div>
          </div>`
        )
        .join('')}
      <div class="line"></div>
      <div class="row"><span>Subtotal</span><span>৳${sale.subtotal.toFixed(2)}</span></div>
      ${sale.discount_amount > 0 ? `<div class="row"><span>Discount</span><span>-৳${sale.discount_amount.toFixed(2)}</span></div>` : ''}
      ${sale.tax_amount > 0 ? `<div class="row"><span>Tax</span><span>৳${sale.tax_amount.toFixed(2)}</span></div>` : ''}
      <div class="row bold" style="font-size:13px;"><span>TOTAL</span><span>৳${sale.total_amount.toFixed(2)}</span></div>
      <div class="row"><span>Paid</span><span>৳${sale.paid_amount.toFixed(2)}</span></div>
      ${sale.due_amount > 0 ? `<div class="row"><span>Due</span><span>৳${sale.due_amount.toFixed(2)}</span></div>` : ''}
      ${sale.change_amount > 0 ? `<div class="row"><span>Change</span><span>৳${sale.change_amount.toFixed(2)}</span></div>` : ''}
      <div class="line"></div>
      <div class="center">${escapeHtml(shop.receipt_footer)}</div>
    </body>
  </html>`;

  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  document.body.appendChild(iframe);

  const doc = iframe.contentDocument || iframe.contentWindow?.document;
  if (doc) {
    doc.open();
    doc.write(html);
    doc.close();
    setTimeout(() => {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
      setTimeout(() => iframe.remove(), 1500);
    }, 150);
  }

  return { mode: 'browser', message: `Opened ${shop.thermal_width} thermal print layout` };
}

export async function kickCashDrawer(): Promise<string> {
  const win = window as unknown as {
    electronPOS?: { kickCashDrawer?: () => Promise<{ ok: boolean }> };
  };
  if (win.electronPOS?.kickCashDrawer) {
    await win.electronPOS.kickCashDrawer();
    return 'Cash drawer kick pulse (ESC p 0) sent via Windows printer port';
  }
  const nav = navigator as unknown as {
    serial?: {
      getPorts: () => Promise<Array<{ writable: WritableStream<Uint8Array> | null; open: (o: { baudRate: number }) => Promise<void> }>>;
    };
  };
  if (nav.serial) {
    try {
      const ports = await nav.serial.getPorts();
      if (ports.length > 0) {
        const port = ports[0];
        if (!port.writable) await port.open({ baudRate: 9600 });
        if (port.writable) {
          const writer = port.writable.getWriter();
          await writer.write(new Uint8Array([0x1b, 0x70, 0x00, 0x19, 0xfa]));
          writer.releaseLock();
          return 'Cash drawer opened via USB Serial';
        }
      }
    } catch {
      // ignore
    }
  }
  return 'Cash drawer pulse queued (connect USB Serial / Electron thermal printer in Shop Settings)';
}

export async function pairUsbSerialPrinter(): Promise<string> {
  const nav = navigator as unknown as {
    serial?: { requestPort: () => Promise<unknown> };
  };
  if (!nav.serial) {
    throw new Error('Web Serial API not supported in this browser; use Windows EXE or browser print dialog.');
  }
  await nav.serial.requestPort();
  return 'USB Thermal Printer paired successfully';
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
