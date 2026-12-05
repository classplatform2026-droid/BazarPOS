import React, { useEffect, useRef, useState } from 'react';
import { Camera, Printer, RefreshCw, ScanBarcode } from 'lucide-react';
import { listProducts } from '../db/posRepository';
import { generateEan13Barcode, renderBarcodeSvg } from '../hardware/barcodeUtils';
import { formatBDT } from '../i18n/translations';
import { Product } from '../types/pos';
import { CameraScannerModal } from './CameraScannerModal';

const BarcodePreviewCard: React.FC<{ product: Product; copies: number }> = ({ product, copies }) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  useEffect(() => {
    renderBarcodeSvg(svgRef.current, product.barcode);
  }, [product.barcode]);

  return (
    <div className="rounded-lg border border-neutral-200 bg-white p-3.5 text-center">
      <div className="truncate text-xs font-semibold text-slate-900">{product.name}</div>
      <div className="text-[11px] font-mono text-emerald-700">{formatBDT(product.retail_price)} / {product.base_unit}</div>
      <div className="mt-2 flex justify-center overflow-hidden">
        <svg ref={svgRef} className="max-w-full" />
      </div>
      <div className="mt-1 text-[11px] text-slate-500">Print sheet qty: {copies}</div>
    </div>
  );
};

export const BarcodesModule: React.FC = () => {
  const [products, setProducts] = useState<Product[]>([]);
  const [selectedId, setSelectedId] = useState<string>('');
  const [customCode, setCustomCode] = useState<string>(generateEan13Barcode());
  const [copies, setCopies] = useState<number>(8);
  const [scanResult, setScanResult] = useState<string>('');
  const [cameraOpen, setCameraOpen] = useState(false);

  const customSvgRef = useRef<SVGSVGElement | null>(null);

  useEffect(() => {
    void listProducts().then((p) => {
      setProducts(p);
      if (p.length > 0) setSelectedId(p[0].id);
    });
  }, []);

  useEffect(() => {
    renderBarcodeSvg(customSvgRef.current, customCode);
  }, [customCode]);

  const selectedProduct = products.find((p) => p.id === selectedId);

  const handlePrintStickerSheet = () => {
    if (!selectedProduct) return;
    window.print();
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Custom Barcode Generator */}
        <div className="rounded-lg border border-neutral-200 bg-white p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900">EAN-13 / CODE128 Label Generator</h2>
            <button
              type="button"
              onClick={() => setCustomCode(generateEan13Barcode())}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Generate EAN-13
            </button>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="text-xs font-medium text-slate-700">
              Select Catalog Product
              <select
                value={selectedId}
                onChange={(e) => {
                  setSelectedId(e.target.value);
                  const found = products.find((p) => p.id === e.target.value);
                  if (found) setCustomCode(found.barcode);
                }}
                className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2.5 text-sm"
              >
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.barcode})
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs font-medium text-slate-700">
              Barcode Value
              <input
                value={customCode}
                onChange={(e) => setCustomCode(e.target.value)}
                className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-3 font-mono text-sm"
              />
            </label>
          </div>

          <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-slate-300 bg-slate-50 p-4">
            <div className="text-xs font-semibold text-slate-800">{selectedProduct?.name || 'Custom Label'}</div>
            <svg ref={customSvgRef} />
          </div>

          <div className="flex items-center justify-between gap-3">
            <label className="flex items-center gap-2 text-xs text-slate-600">
              Sticker Copies
              <input
                type="number"
                min={1}
                max={48}
                value={copies}
                onChange={(e) => setCopies(Math.max(1, Number(e.target.value) || 1))}
                className="h-9 w-20 rounded-lg border border-slate-300 px-2.5 font-mono text-sm"
              />
            </label>
            <button
              type="button"
              onClick={handlePrintStickerSheet}
              className="inline-flex h-10 items-center gap-2 rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800"
            >
              <Printer className="h-4 w-4" />
              Print Barcode Stickers
            </button>
          </div>
        </div>

        {/* USB / Bluetooth & Camera Scanner Test Console */}
        <div className="rounded-lg border border-neutral-200 bg-white p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900">Hardware Scanner Verification</h2>
            <button
              type="button"
              onClick={() => setCameraOpen(true)}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 text-xs font-semibold text-white hover:bg-emerald-700"
            >
              <Camera className="h-4 w-4" />
              Open Camera Scanner
            </button>
          </div>
          <p className="text-xs text-slate-600">
            USB and Bluetooth HID barcode scanners work automatically anywhere in BazarPOS. Test a scan below or open
            the mobile camera scanner.
          </p>
          <div className="flex items-center gap-2">
            <ScanBarcode className="h-5 w-5 text-slate-400" />
            <input
              data-barcode-input="true"
              value={scanResult}
              onChange={(e) => setScanResult(e.target.value)}
              placeholder="Scan with USB/Bluetooth gun here..."
              className="h-10 flex-1 rounded-lg border border-slate-300 px-3 font-mono text-sm"
            />
          </div>
          {scanResult && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
              {(() => {
                const match = products.find((p) => p.barcode === scanResult.trim() || p.sku === scanResult.trim());
                return match ? (
                  <div className="font-medium text-emerald-700">
                    Matched: {match.name} · {formatBDT(match.retail_price)} · Stock: {match.current_stock}{' '}
                    {match.base_unit}
                  </div>
                ) : (
                  <div className="text-amber-700">No catalog item matches "{scanResult}"</div>
                );
              })()}
            </div>
          )}
        </div>
      </div>

      {/* Catalog Label Sheet Grid */}
      <div>
        <h3 className="mb-3 text-sm font-semibold text-slate-900">Catalog Barcode Sheet</h3>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {products.slice(0, 8).map((p) => (
            <BarcodePreviewCard key={p.id} product={p} copies={copies} />
          ))}
        </div>
      </div>

      <CameraScannerModal
        open={cameraOpen}
        onClose={() => setCameraOpen(false)}
        onDetected={(code) => setScanResult(code)}
      />
    </div>
  );
};
