import { useEffect, useState } from 'react';
import { Download, Maximize2, Printer, X } from 'lucide-react';
import { useApi } from '../../lib/hooks';
import { date as fmtDate } from '../../lib/format';
import { Alert, Button, Card, PageHeader, Spinner } from '../../components/ui';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Print a wallet-sized meal pass through a hidden iframe (no popup blockers). */
export function printQrCard(qr) {
  const french = localStorage.getItem('campus-meals-language') === 'fr';
  const title = french ? 'Titre de repas' : 'Meal pass';
  const code = french ? 'Code' : 'Code';
  const validUntil = french ? 'valable jusqu’au' : 'valid until';
  const warning = french ? 'Titre personnel. Ne le partagez pas.' : 'Personal pass. Do not share.';
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  doc.open();
  doc.write(`<!doctype html><html lang="${french ? 'fr' : 'en'}"><head><title>${title}</title><style>
    body{font-family:'Source Sans 3',system-ui,sans-serif;display:flex;justify-content:center;padding:24px;color:#0B1F38}
    .card{width:320px;border:2px solid #0F2A4A;border-radius:14px;overflow:hidden;text-align:center}
    .top{background:#0F2A4A;color:#fff;padding:10px 14px;font-weight:700;font-size:16px}
    img{width:240px;height:240px;margin:14px auto 4px;display:block}
    .name{font-size:20px;font-weight:700;margin:4px 0 0}.id{color:#475569;margin:2px 0 12px}
    .foot{border-top:1px solid #E2E8F0;padding:8px;font-size:12px;color:#64748B}
  </style></head><body><div class="card"><div class="top">Campus Meals · ${title}</div>
    <img src="${qr.image}" alt="QR"/><p class="name">${esc(qr.full_name)}</p><p class="id">${esc(qr.student_number)}</p>
    <div class="foot">${code} …${esc(qr.token_hint)} · ${validUntil} ${esc(fmtDate(qr.expires_at))}<br/>${warning}</div></div></body></html>`);
  doc.close();
  const go = () => { frame.contentWindow.focus(); frame.contentWindow.print(); setTimeout(() => frame.remove(), 1500); };
  const img = doc.querySelector('img');
  if (img.complete) setTimeout(go, 50); else img.onload = go;
}

export default function MyQr() {
  const { data, error, loading } = useApi('/me/student/qr');
  const [full, setFull] = useState(false);
  useEffect(() => {
    if (!full) return undefined;
    const k = (e) => e.key === 'Escape' && setFull(false);
    document.addEventListener('keydown', k);
    return () => document.removeEventListener('keydown', k);
  }, [full]);

  if (loading && !data) return <Spinner />;
  return (
    <div>
      <PageHeader title="My meal QR code" description="Show this at the cafeteria counter. Staff scan it for each lunch and dinner." />
      {error ? <Alert tone="warn" title="No QR code yet">{error.message}</Alert> : (
        <Card>
          <div className="flex flex-col items-center text-center">
            <button type="button" onClick={() => setFull(true)} className="rounded-xl p-2 ring-1 ring-slate-200 hover:ring-brand-500" aria-label="Show QR code full screen">
              <img src={data.image} alt="Your meal QR code" className="h-64 w-64 sm:h-72 sm:w-72" />
            </button>
            <p className="mt-3 text-xl font-bold text-navy-900">{data.full_name}</p>
            <p className="text-slate-600">{data.student_number}</p>
            <p className="mt-1 text-sm text-slate-500">Code ending …{data.token_hint} · valid until {fmtDate(data.expires_at)}</p>
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              <Button icon={Maximize2} onClick={() => setFull(true)}>Show at counter</Button>
              <a href={data.image} download={`meal-qr-${data.student_number}.png`}><Button variant="secondary" icon={Download}>Download</Button></a>
              <Button variant="secondary" icon={Printer} onClick={() => printQrCard(data)}>Print</Button>
            </div>
            <Alert tone="info" className="mt-6 max-w-md text-left">
              This code is personal. Anyone holding it could eat on your plan, so do not share screenshots. If your phone is lost, ask the dining office to issue a new code; the old one stops working at once.
            </Alert>
          </div>
        </Card>
      )}
      {full && data && (
        <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-white p-6" role="dialog" aria-label="QR code full screen">
          <button type="button" onClick={() => setFull(false)} className="absolute right-4 top-4 rounded-full bg-slate-100 p-2" aria-label="Close"><X className="h-6 w-6" /></button>
          <img src={data.image} alt="Your meal QR code" className="w-[min(88vw,480px)]" />
          <p className="mt-4 text-2xl font-bold text-navy-900">{data.full_name}</p>
          <p className="text-lg text-slate-600">{data.student_number}</p>
          <p className="mt-2 text-sm text-slate-500">Turn your screen brightness up for faster scanning.</p>
        </div>
      )}
    </div>
  );
}
