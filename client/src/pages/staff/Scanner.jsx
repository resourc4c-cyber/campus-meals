import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Camera, CameraOff, CheckCircle2, Keyboard, Loader2, RotateCcw, Volume2, VolumeX, XCircle } from 'lucide-react';
import { api } from '../../lib/api';
import { useApi } from '../../lib/hooks';
import { mealName, money, time as fmtTime, titleCase } from '../../lib/format';
import { Avatar, Badge, Button, Card, Select, cx, scanBadge } from '../../components/ui';

// Verdict styling. Green = serve, orange = stop but not a payment problem, red = refuse.
const VERDICT = {
  APPROVED: { tone: 'ok', icon: CheckCircle2, label: 'Meal recorded' },
  ALREADY_SERVED: { tone: 'warn', icon: AlertTriangle, label: 'Already served' },
  OUTSIDE_MEAL_TIME: { tone: 'warn', icon: AlertTriangle, label: 'Outside meal time' },
  MEAL_NOT_AVAILABLE: { tone: 'warn', icon: AlertTriangle, label: 'Meal not available' },
  NOT_IN_PLAN: { tone: 'warn', icon: AlertTriangle, label: 'Not in meal plan' },
  PAYMENT_NOT_VALID: { tone: 'bad', icon: XCircle, label: 'Payment not valid' },
  PAYMENT_OVERDUE: { tone: 'bad', icon: XCircle, label: 'Payment overdue' },
  ACCOUNT_INACTIVE: { tone: 'bad', icon: XCircle, label: 'Account not active' },
  INVALID_QR: { tone: 'bad', icon: XCircle, label: 'Invalid QR code' },
  QR_EXPIRED: { tone: 'bad', icon: XCircle, label: 'QR code expired' },
  QUEUED: { tone: 'warn', icon: AlertTriangle, label: 'Queued offline' },
};
const PANEL = { ok: 'bg-ok-600', warn: 'bg-warn-600', bad: 'bg-bad-600' };

function beep(tone) {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const notes = tone === 'ok' ? [880, 1320] : tone === 'warn' ? [660, 660] : [300, 220];
    notes.forEach((f, i) => {
      const o = ctx.createOscillator(); const g = ctx.createGain();
      o.frequency.value = f; o.type = 'sine';
      g.gain.setValueAtTime(0.18, ctx.currentTime + i * 0.14);
      g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + i * 0.14 + 0.12);
      o.connect(g); g.connect(ctx.destination);
      o.start(ctx.currentTime + i * 0.14); o.stop(ctx.currentTime + i * 0.14 + 0.13);
    });
    setTimeout(() => ctx.close(), 600);
  } catch { /* audio unavailable */ }
}

function CameraReader({ onRead, active }) {
  const ref = useRef(null);
  const scanner = useRef(null);
  const [state, setState] = useState('starting');
  const [msg, setMsg] = useState('');

  useEffect(() => {
    if (!active) return undefined;
    let cancelled = false;
    (async () => {
      setState('starting');
      try {
        const { Html5Qrcode } = await import('html5-qrcode');
        if (cancelled) return;
        const s = new Html5Qrcode('qr-camera', { verbose: false });
        scanner.current = s;
        await s.start({ facingMode: 'environment' }, { fps: 10, qrbox: (w, h) => { const m = Math.floor(Math.min(w, h) * 0.7); return { width: m, height: m }; } },
          (text) => onRead(text), () => {});
        if (!cancelled) setState('running');
      } catch (e) {
        if (!cancelled) {
          setState('error');
          const name = e?.name || '';
          setMsg(name === 'NotAllowedError' ? 'Camera permission was refused. Allow camera access in the browser, or use the keyboard / USB scanner input.'
            : 'No camera could be started on this device. Use the keyboard / USB scanner input instead.');
        }
      }
    })();
    return () => {
      cancelled = true;
      const s = scanner.current; scanner.current = null;
      if (s) s.stop().then(() => s.clear()).catch(() => {});
    };
  }, [active, onRead]);

  return (
    <div className="relative overflow-hidden rounded-xl bg-navy-900" ref={ref}>
      <div id="qr-camera" className="aspect-square w-full sm:aspect-[4/3] [&_video]:!h-full [&_video]:!w-full [&_video]:object-cover" />
      {state !== 'running' && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-6 text-center text-slate-200">
          {state === 'starting' ? <><Loader2 className="h-6 w-6 animate-spin" />Starting camera…</> : <><CameraOff className="h-7 w-7" /><p className="max-w-xs text-[15px]">{msg}</p></>}
        </div>
      )}
    </div>
  );
}

export default function Scanner() {
  const status = useApi('/staff/scan/status');
  const [mode, setMode] = useState('keyboard');
  const [location, setLocation] = useState('');
  const [mealType, setMealType] = useState('');
  const [manual, setManual] = useState('');
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState([]);
  const [sound, setSound] = useState(true);
  const [queuedCount, setQueuedCount] = useState(() => {
    try { return JSON.parse(localStorage.getItem('campus-meals-offline-scans') || '[]').length; } catch { return 0; }
  });
  const inputRef = useRef(null);
  const lastRead = useRef({ text: '', at: 0 });
  const busyRef = useRef(false);

  useEffect(() => { if (status.data && !location) setLocation(status.data.default_location); }, [status.data, location]);
  // Keep the clock/counts fresh.
  useEffect(() => { const t = setInterval(() => status.reload(), 30000); return () => clearInterval(t); }, [status.reload]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const flush = async () => {
      if (!navigator.onLine) return;
      let queue = [];
      try { queue = JSON.parse(localStorage.getItem('campus-meals-offline-scans') || '[]'); } catch { queue = []; }
      if (!queue.length) return;
      const remaining = [];
      for (const item of queue) {
        try { await api.post('/staff/scan', item); }
        catch (e) { remaining.push(item); }
      }
      localStorage.setItem('campus-meals-offline-scans', JSON.stringify(remaining));
      setQueuedCount(remaining.length);
      if (remaining.length < queue.length) status.reload();
    };
    window.addEventListener('online', flush);
    flush();
    return () => window.removeEventListener('online', flush);
  }, [status]);

  const submit = useCallback(async (payload) => {
    const text = String(payload || '').trim();
    if (!text || busyRef.current) return;
    const now = Date.now();
    // The camera reports the same code many times a second; ignore repeats for 4 s.
    if (text === lastRead.current.text && now - lastRead.current.at < 4000) return;
    lastRead.current = { text, at: now };
    busyRef.current = true; setBusy(true);
    try {
      const r = await api.post('/staff/scan', { payload: text, meal_type: mealType || undefined, location: location || undefined });
      setResult(r);
      const v = VERDICT[r.result] || VERDICT.INVALID_QR;
      if (sound) beep(v.tone);
      setHistory((h) => [{ ...r, key: `${now}` }, ...h].slice(0, 12));
      status.reload();
    } catch (e) {
      if (!navigator.onLine || e?.status === undefined || e?.status >= 500) {
        const queueItem = { payload: text, meal_type: mealType || undefined, location: location || undefined };
        let queue = [];
        try { queue = JSON.parse(localStorage.getItem('campus-meals-offline-scans') || '[]'); } catch { queue = []; }
        queue.push(queueItem);
        localStorage.setItem('campus-meals-offline-scans', JSON.stringify(queue.slice(-100)));
        setQueuedCount(Math.min(queue.length, 100));
        setResult({ result: 'QUEUED', title: 'Queued offline', message: 'The scan will be sent automatically when the connection returns.' });
        if (sound) beep('warn');
      } else {
      setResult({ result: 'ERROR', title: 'Scan failed', message: e.message });
      if (sound) beep('bad');
      }
    } finally {
      busyRef.current = false; setBusy(false);
      setManual('');
      inputRef.current?.focus();
    }
  }, [mealType, location, sound, status]);

  const s = status.data;
  const current = s?.current_meal;
  const v = result ? (VERDICT[result.result] || { tone: 'bad', icon: XCircle, label: result.title || 'Error' }) : null;

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-navy-900 sm:text-[28px]">Meal scanner</h1>
          <p className="mt-1 text-slate-600">
            {s ? (current ? <><span className="font-semibold text-ok-700">{mealName(current)} is being served</span> · {s.time} campus time</>
              : <>No meal is being served right now ({s.time}). Lunch {s.windows.LUNCH.start}–{s.windows.LUNCH.end}, dinner {s.windows.DINNER.start}–{s.windows.DINNER.end}.</>) : 'Loading…'}
          </p>
        </div>
        {s && (
          <div className="flex gap-2 text-center">
            <div className="rounded-lg bg-white px-4 py-2 ring-1 ring-slate-200"><p className="text-xl font-bold tabular-nums text-navy-900">{s.counts.lunch || 0}</p><p className="text-sm text-slate-500">Lunches today</p></div>
            <div className="rounded-lg bg-white px-4 py-2 ring-1 ring-slate-200"><p className="text-xl font-bold tabular-nums text-navy-900">{s.counts.dinner || 0}</p><p className="text-sm text-slate-500">Dinners today</p></div>
            {queuedCount > 0 && <div className="rounded-lg bg-warn-50 px-4 py-2 ring-1 ring-warn-100"><p className="text-xl font-bold tabular-nums text-warn-700">{queuedCount}</p><p className="text-sm text-warn-700">Queued offline</p></div>}
          </div>
        )}
      </div>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <div className="space-y-4">
          <Card bodyClass="p-4">
            <div className="mb-4 flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-lg bg-slate-100 p-1" role="tablist" aria-label="Input method">
                {[['keyboard', Keyboard, 'USB scanner / keyboard'], ['camera', Camera, 'Camera']].map(([k, Icon, label]) => (
                  <button key={k} type="button" role="tab" aria-selected={mode === k} onClick={() => setMode(k)}
                    className={cx('inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-semibold', mode === k ? 'bg-white text-navy-900 shadow-sm' : 'text-slate-600')}>
                    <Icon className="h-4 w-4" />{label}
                  </button>
                ))}
              </div>
              <button type="button" onClick={() => setSound(!sound)} className="ml-auto rounded-md p-2 text-slate-600 hover:bg-slate-100" aria-label={sound ? 'Mute sounds' : 'Turn sounds on'}>
                {sound ? <Volume2 className="h-5 w-5" /> : <VolumeX className="h-5 w-5" />}
              </button>
            </div>

            {mode === 'camera' ? <CameraReader active onRead={submit} /> : (
              <form onSubmit={(e) => { e.preventDefault(); lastRead.current = { text: '', at: 0 }; submit(manual); }}>
                <label htmlFor="scan-input" className="mb-1 block text-sm font-semibold text-navy-800">Scan a QR code</label>
                <p className="mb-2 text-sm text-slate-500">Keep this box selected. A USB or Bluetooth scanner types the code and presses Enter for you.</p>
                <div className="flex gap-2">
                  <input id="scan-input" ref={inputRef} autoFocus autoComplete="off" spellCheck={false} value={manual} onChange={(e) => setManual(e.target.value)}
                    placeholder="CMQR1:…" className="h-12 min-w-0 flex-1 rounded-lg border-2 border-brand-500 px-3 font-mono text-[15px] focus:outline-none focus:ring-4 focus:ring-brand-100" />
                  <Button type="submit" size="lg" loading={busy} disabled={!manual.trim()}>Check</Button>
                </div>
              </form>
            )}

            <div className="mt-4 grid grid-cols-2 gap-3">
              <label className="block"><span className="mb-1 block text-sm font-semibold text-navy-800">Location</span>
                <Select value={location} onChange={(e) => setLocation(e.target.value)}>
                  {(s?.locations || []).map((l) => <option key={l} value={l}>{l}</option>)}
                </Select>
              </label>
              <label className="block"><span className="mb-1 block text-sm font-semibold text-navy-800">Meal</span>
                <Select value={mealType} onChange={(e) => setMealType(e.target.value)}>
                  <option value="">Automatic (by time)</option>
                  <option value="LUNCH">Lunch</option>
                  <option value="DINNER">Dinner</option>
                </Select>
              </label>
            </div>
          </Card>
        </div>

        <div className="space-y-4">
          <div aria-live="assertive" data-testid="scan-result">
            {!result ? (
              <div className="flex min-h-[320px] flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 bg-white p-8 text-center">
                <p className="text-lg font-semibold text-navy-800">Ready to scan</p>
                <p className="mt-1 max-w-sm text-slate-500">The verdict appears here in full colour: green to serve, orange to stop, red to refuse.</p>
              </div>
            ) : (
              <div className={cx('overflow-hidden rounded-xl text-white shadow-lg', PANEL[v.tone])}>
                <div className="flex items-center gap-4 p-6 sm:p-7">
                  <v.icon className="h-14 w-14 shrink-0 sm:h-16 sm:w-16" strokeWidth={2.2} />
                  <div className="min-w-0">
                    <p className="text-3xl font-bold leading-tight sm:text-4xl" data-testid="verdict">{v.label}</p>
                    <p className="mt-1 text-[17px] text-white/90">{result.message}</p>
                  </div>
                </div>
                {result.student && (
                  <div className="flex flex-wrap items-center gap-4 bg-black/15 px-6 py-5 sm:px-7">
                    <Avatar name={result.student.full_name} photo={result.student.photo_data} size={76} />
                    <div className="min-w-0 flex-1">
                      <p className="text-2xl font-bold">{result.student.full_name}</p>
                      <p className="text-white/85">{result.student.student_number} · {result.student.faculty} · Year {result.student.year_of_study}</p>
                      <p className="text-white/85">{result.student.meal_plan}</p>
                    </div>
                    <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-[15px]">
                      <dt className="text-white/75">Meal</dt><dd className="font-semibold">{mealName(result.meal_type)}</dd>
                      <dt className="text-white/75">Time</dt><dd className="font-semibold">{fmtTime(result.scanned_at)}</dd>
                      {result.payment && <><dt className="text-white/75">Payment</dt><dd className="font-semibold">{titleCase(result.payment.status)}</dd></>}
                      {result.payment?.balance > 0 && <><dt className="text-white/75">Balance</dt><dd className="font-semibold">{money(result.payment.balance)}</dd></>}
                    </dl>
                  </div>
                )}
              </div>
            )}
          </div>
          {result && <Button variant="secondary" icon={RotateCcw} onClick={() => { setResult(null); inputRef.current?.focus(); }}>Clear for next student</Button>}

          <Card title="This session" subtitle="Your last scans on this device" bodyClass="">
            {!history.length ? <p className="px-5 py-6 text-slate-500">No scans yet.</p> : (
              <ul className="divide-y divide-slate-100">
                {history.map((h) => (
                  <li key={h.key} className="flex items-center gap-3 px-5 py-2.5 text-[15px]">
                    <span className="w-12 tabular-nums text-slate-500">{fmtTime(h.scanned_at)}</span>
                    <span className="min-w-0 flex-1 truncate font-medium">{h.student?.full_name || 'Unknown code'}</span>
                    {h.result === 'ERROR' ? <Badge tone="bad">Error</Badge> : scanBadge(h.result)}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
