import { androidBridge } from '../lib/native.js';

export function ScanQrButton({ label = 'Scan QR code' }: { label?: string }) {
  const bridge = androidBridge();
  if (typeof bridge?.scanQr !== 'function') return null;
  return <button type="button" className="btn btn--primary" onClick={() => bridge.scanQr?.()}>{label}</button>;
}
