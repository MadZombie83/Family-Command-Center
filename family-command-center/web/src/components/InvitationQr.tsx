import { useEffect, useRef, useState } from 'react';

export function InvitationQr({ value, label = 'Private household invitation QR code', hint = 'Scan with the intended phone’s camera. Open in FCC app before accepting if you use the Android app. This invitation works once.' }: { value: string; label?: string; hint?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    void import('qrcode-generator').then(({ default: qrcode }) => {
      if (cancelled || !canvas.current) return;
      const code = qrcode(0, 'M');
      code.addData(value, 'Byte');
      code.make();
      const cell = 5;
      const margin = cell * 4;
      const size = code.getModuleCount() * cell + margin * 2;
      canvas.current.width = size;
      canvas.current.height = size;
      const context = canvas.current.getContext('2d');
      if (!context) throw new Error('Canvas is unavailable');
      context.fillStyle = '#fff';
      context.fillRect(0, 0, size, size);
      context.translate(margin, margin);
      code.renderTo2dContext(context, cell);
    }).catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [value]);
  return <div className="invitation-qr">
    {failed ? <p role="status">The QR code could not be displayed. Use the copy or share option.</p>
      : <canvas ref={canvas} role="img" aria-label={label}
        style={{ width: 'min(264px, 100%)', height: 'auto', imageRendering: 'pixelated', background: '#fff', borderRadius: 8 }} />}
    <p className="field__hint">{hint}</p>
  </div>;
}
