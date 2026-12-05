import JsBarcode from 'jsbarcode';

export function generateEan13Barcode(): string {
  // Bangladeshi GS1-style prefix 894 + 9 random digits + valid EAN-13 checksum
  const base = '894' + Math.floor(100000000 + Math.random() * 900000000).toString();
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    const digit = Number(base[i]);
    sum += i % 2 === 0 ? digit : digit * 3;
  }
  const check = (10 - (sum % 10)) % 10;
  return base + String(check);
}

export function renderBarcodeSvg(svgEl: SVGSVGElement | null, code: string): void {
  if (!svgEl || !code.trim()) return;
  try {
    const format = /^\d{13}$/.test(code.trim()) ? 'EAN13' : 'CODE128';
    JsBarcode(svgEl, code.trim(), {
      format,
      lineColor: '#0f172a',
      width: 1.7,
      height: 44,
      displayValue: true,
      fontSize: 11,
      margin: 4,
    });
  } catch {
    try {
      JsBarcode(svgEl, code.trim(), {
        format: 'CODE128',
        lineColor: '#0f172a',
        width: 1.5,
        height: 44,
        displayValue: true,
        fontSize: 11,
        margin: 4,
      });
    } catch {
      // Invalid barcode input
    }
  }
}

// Global USB / Bluetooth HID Keyboard-Wedge Scanner Listener
// Hardware scanners type characters rapidly (< 45ms between keys) and terminate with Enter.
export function attachHidBarcodeListener(onScan: (barcode: string) => void): () => void {
  let buffer = '';
  let lastKeyTime = 0;

  const handler = (e: KeyboardEvent) => {
    const target = e.target as HTMLElement | null;
    const isTypingInForm =
      target &&
      (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT') &&
      target.getAttribute('data-barcode-input') !== 'true';

    // If user is typing normally inside a non-scanner input, don't hijack unless speed is scanner-fast
    const now = performance.now();
    if (now - lastKeyTime > 80) {
      buffer = '';
    }
    lastKeyTime = now;

    if (e.key === 'Enter') {
      if (buffer.length >= 6 && (!isTypingInForm || now - lastKeyTime < 60)) {
        const scanned = buffer.trim();
        buffer = '';
        if (scanned.length >= 6) {
          onScan(scanned);
        }
      } else {
        buffer = '';
      }
      return;
    }

    if (e.key.length === 1) {
      buffer += e.key;
    }
  };

  window.addEventListener('keydown', handler);
  return () => window.removeEventListener('keydown', handler);
}
