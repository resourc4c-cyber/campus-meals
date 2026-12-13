import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronLeft, ChevronRight, Eye, EyeOff, Info, Loader2, X, XCircle } from 'lucide-react';
import { initials } from '../lib/format';

export const cx = (...c) => c.filter(Boolean).join(' ');

// ---------------------------------------------------------------- Buttons
const BTN = {
  primary: 'bg-brand-600 text-white hover:bg-brand-700 focus-visible:ring-brand-500',
  secondary: 'bg-white text-navy-800 border border-slate-300 hover:bg-slate-50 focus-visible:ring-brand-500',
  danger: 'bg-bad-600 text-white hover:bg-bad-700 focus-visible:ring-bad-600',
  success: 'bg-ok-600 text-white hover:bg-ok-700 focus-visible:ring-ok-600',
  ghost: 'text-navy-700 hover:bg-slate-100 focus-visible:ring-brand-500',
};
export function Button({ variant = 'primary', size = 'md', loading, icon: Icon, className, children, disabled, ...rest }) {
  const sz = size === 'sm' ? 'h-8 px-3 text-sm gap-1.5' : size === 'lg' ? 'h-12 px-5 text-base gap-2' : 'h-10 px-4 text-[15px] gap-2';
  return (
    <button
      type="button"
      disabled={disabled || loading}
      className={cx('inline-flex items-center justify-center rounded-lg font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 disabled:opacity-55 disabled:cursor-not-allowed whitespace-nowrap', sz, BTN[variant], className)}
      {...rest}
    >
      {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : Icon ? <Icon className="h-4 w-4" /> : null}
      {children}
    </button>
  );
}

// ---------------------------------------------------------------- Forms
export function Field({ label, error, hint, children, className, required }) {
  return (
    <label className={cx('block', className)}>
      {label && <span className="mb-1 block text-sm font-semibold text-navy-800">{label}{required && <span className="text-bad-600"> *</span>}</span>}
      {children}
      {error ? <span className="mt-1 block text-sm text-bad-600">{error}</span> : hint ? <span className="mt-1 block text-sm text-slate-500">{hint}</span> : null}
    </label>
  );
}
const inputCls = 'w-full h-10 rounded-lg border border-slate-300 bg-white px-3 text-[15px] text-slate-900 placeholder:text-slate-400 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100 disabled:bg-slate-100';
export const Input = ({ className, invalid, type, ...p }) => {
  const [visible, setVisible] = useState(false);
  if (type !== 'password') {
    return <input type={type} className={cx(inputCls, invalid && 'border-bad-600', className)} {...p} />;
  }
  return (
    <div className="relative">
      <input
        type={visible ? 'text' : 'password'}
        className={cx(inputCls, 'pr-10', invalid && 'border-bad-600', className)}
        {...p}
      />
      <button
        type="button"
        onClick={() => setVisible((value) => !value)}
        className="absolute inset-y-0 right-0 flex w-10 items-center justify-center rounded-r-lg text-slate-500 hover:text-navy-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500"
        aria-label={visible ? 'Hide password' : 'Show password'}
        title={visible ? 'Hide password' : 'Show password'}
      >
        {visible ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
      </button>
    </div>
  );
};
export const Select = ({ className, children, invalid, ...p }) => <select className={cx(inputCls, 'pr-8', invalid && 'border-bad-600', className)} {...p}>{children}</select>;
export const Textarea = ({ className, ...p }) => <textarea className={cx(inputCls, 'h-auto py-2 min-h-[84px]', className)} {...p} />;

export function Checkbox({ label, checked, onChange, disabled }) {
  return (
    <label className="inline-flex items-center gap-2 text-[15px] text-slate-800 cursor-pointer select-none">
      <input type="checkbox" className="h-4 w-4 rounded border-slate-400 text-brand-600 focus:ring-brand-500" checked={!!checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

// ---------------------------------------------------------------- Layout bits
export function Card({ title, actions, children, className, bodyClass, subtitle }) {
  return (
    <section className={cx('min-w-0 rounded-xl border border-slate-200 bg-white shadow-card', className)}>
      {(title || actions) && (
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-5 py-3.5">
          <div>
            {title && <h2 className="text-[17px] font-semibold text-navy-800">{title}</h2>}
            {subtitle && <p className="text-sm text-slate-500">{subtitle}</p>}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={cx(bodyClass ?? 'p-5')}>{children}</div>
    </section>
  );
}

export function PageHeader({ title, description, actions }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-2xl font-bold text-navy-900 sm:text-[28px]">{title}</h1>
        {description && <p className="mt-1 text-slate-600">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function Stat({ label, value, sub, tone = 'default', icon: Icon }) {
  const tones = { default: 'text-navy-900', ok: 'text-ok-700', bad: 'text-bad-700', warn: 'text-warn-700', brand: 'text-brand-700' };
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-card">
      <div className="flex items-start justify-between gap-2">
        <p className="text-sm font-medium text-slate-600">{label}</p>
        {Icon && <Icon className="h-4 w-4 text-slate-400" />}
      </div>
      <p className={cx('mt-1 text-2xl font-bold tabular-nums', tones[tone])}>{value}</p>
      {sub && <p className="mt-0.5 text-sm text-slate-500">{sub}</p>}
    </div>
  );
}

// ---------------------------------------------------------------- Status badges
const TONE = {
  ok: 'bg-ok-50 text-ok-700 ring-ok-100', bad: 'bg-bad-50 text-bad-700 ring-bad-100', warn: 'bg-warn-50 text-warn-700 ring-warn-100',
  info: 'bg-brand-50 text-brand-700 ring-brand-100', muted: 'bg-slate-100 text-slate-600 ring-slate-200',
};
const STATUS = {
  PAID: ['ok', 'Paid'], PARTIALLY_PAID: ['warn', 'Partially paid'], UNPAID: ['muted', 'Unpaid'], OVERDUE: ['bad', 'Overdue'], REFUNDED: ['info', 'Refunded'], NO_BILL: ['muted', 'No bill'],
  ACTIVE: ['ok', 'Active'], APPROVED: ['info', 'Approved'], PENDING: ['warn', 'Pending'], INACTIVE: ['muted', 'Inactive'], SUSPENDED: ['bad', 'Suspended'], REJECTED: ['bad', 'Rejected'],
  COMPLETED: ['ok', 'Completed'], SERVED: ['ok', 'Served'],
  APPROVED_SCAN: ['ok', 'Approved'], ALREADY_SERVED: ['warn', 'Already served'], INVALID_QR: ['bad', 'Invalid QR'], QR_EXPIRED: ['bad', 'QR expired'],
  ACCOUNT_INACTIVE: ['bad', 'Account inactive'], PAYMENT_NOT_VALID: ['bad', 'Payment not valid'], PAYMENT_OVERDUE: ['bad', 'Payment overdue'],
  OUTSIDE_MEAL_TIME: ['warn', 'Outside meal time'], MEAL_NOT_AVAILABLE: ['warn', 'Meal not available'], NOT_IN_PLAN: ['warn', 'Not in plan'],
  PRESENT: ['ok', 'Present'], ABSENT: ['muted', 'Absent'], MOCK_SENT: ['info', 'Sent (mock)'], SENT: ['ok', 'Sent'], FAILED: ['bad', 'Failed'], QUEUED: ['muted', 'Queued'],
  ADMIN: ['info', 'Admin'], STAFF: ['muted', 'Staff'], STUDENT: ['muted', 'Student'], LUNCH: ['info', 'Lunch'], DINNER: ['info', 'Dinner'],
};
export function Badge({ status, tone, children }) {
  const [t, label] = STATUS[status] || [tone || 'muted', children || status];
  return <span className={cx('inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-[13px] font-semibold ring-1 ring-inset', TONE[tone || t])}>{children || label}</span>;
}
export const scanBadge = (result) => <Badge status={result === 'APPROVED' ? 'APPROVED_SCAN' : result} />;

export function Progress({ value, tone }) {
  const v = Math.max(0, Math.min(100, value || 0));
  const color = tone || (v >= 100 ? 'bg-ok-600' : v > 0 ? 'bg-warn-600' : 'bg-slate-300');
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100" role="progressbar" aria-valuenow={v} aria-valuemin={0} aria-valuemax={100}>
      <div className={cx('h-full rounded-full', color)} style={{ width: `${v}%` }} />
    </div>
  );
}

export function Avatar({ name, photo, size = 40 }) {
  if (photo) return <img src={photo} alt="" className="rounded-full object-cover bg-slate-100" style={{ width: size, height: size }} />;
  return (
    <span className="inline-flex items-center justify-center rounded-full bg-brand-100 font-semibold text-brand-800" style={{ width: size, height: size, fontSize: size * 0.38 }}>
      {initials(name)}
    </span>
  );
}

// ---------------------------------------------------------------- Tables
export function Table({ columns, rows, empty = 'Nothing to show yet.', onRowClick, rowKey = 'id', loading, footer, compact }) {
  return (
    <div className="overflow-x-auto">
      <table className={cx('w-full text-left text-[15px]', compact ? 'min-w-[420px]' : 'min-w-[640px]')}>
        <thead>
          <tr className="border-b border-slate-200 bg-slate-50/70">
            {columns.map((c) => (
              <th key={c.key} className={cx('px-4 py-2.5 text-sm font-semibold text-slate-600', c.right && 'text-right', c.className)}>{c.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {loading && !rows?.length ? (
            <tr><td colSpan={columns.length} className="px-4 py-10 text-center text-slate-500"><Loader2 className="mx-auto h-5 w-5 animate-spin" /></td></tr>
          ) : !rows?.length ? (
            <tr><td colSpan={columns.length} className="px-4 py-10 text-center text-slate-500">{empty}</td></tr>
          ) : rows.map((r, i) => (
            <tr key={r[rowKey] ?? i} onClick={onRowClick ? () => onRowClick(r) : undefined}
              className={cx('border-b border-slate-100 last:border-0', onRowClick && 'cursor-pointer hover:bg-brand-50/50')}>
              {columns.map((c) => (
                <td key={c.key} className={cx('px-4 py-2.5 align-middle', c.right && 'text-right tabular-nums', c.className)}>
                  {c.render ? c.render(r) : r[c.key] ?? '—'}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        {footer}
      </table>
    </div>
  );
}

export function Pagination({ page, pageSize, total, onPage }) {
  const pages = Math.max(1, Math.ceil((total || 0) / pageSize));
  if (!total) return null;
  const from = (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  return (
    <div className="flex items-center justify-between gap-3 border-t border-slate-100 px-4 py-3 text-sm text-slate-600">
      <span className="tabular-nums">{from}–{to} of {total}</span>
      <div className="flex items-center gap-1">
        <Button variant="ghost" size="sm" icon={ChevronLeft} disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label="Previous page" />
        <span className="px-2 tabular-nums">Page {page} of {pages}</span>
        <Button variant="ghost" size="sm" icon={ChevronRight} disabled={page >= pages} onClick={() => onPage(page + 1)} aria-label="Next page" />
      </div>
    </div>
  );
}

export function FilterBar({ children }) {
  return <div className="flex flex-wrap items-end gap-3 border-b border-slate-100 p-4">{children}</div>;
}

// ---------------------------------------------------------------- Feedback
export function Spinner({ label = 'Loading…' }) {
  return <div className="flex items-center justify-center gap-2 py-16 text-slate-500"><Loader2 className="h-5 w-5 animate-spin" />{label}</div>;
}

export function Alert({ tone = 'info', title, children, className }) {
  const map = { info: [Info, 'bg-brand-50 text-brand-800 border-brand-100'], ok: [CheckCircle2, 'bg-ok-50 text-ok-700 border-ok-100'],
    warn: [AlertTriangle, 'bg-warn-50 text-warn-700 border-warn-100'], bad: [XCircle, 'bg-bad-50 text-bad-700 border-bad-100'] };
  const [Icon, cls] = map[tone];
  return (
    <div className={cx('flex gap-3 rounded-lg border p-3.5', cls, className)} role={tone === 'bad' ? 'alert' : 'status'}>
      <Icon className="mt-0.5 h-5 w-5 shrink-0" />
      <div className="text-[15px]">{title && <p className="font-semibold">{title}</p>}{children}</div>
    </div>
  );
}

export function ErrorState({ error, onRetry }) {
  return (
    <Alert tone="bad" title="Something went wrong">
      <p>{error?.message || 'Could not load this page.'}</p>
      {onRetry && <button type="button" className="mt-1 font-semibold underline" onClick={onRetry}>Try again</button>}
    </Alert>
  );
}

export function Modal({ open, onClose, title, children, footer, wide }) {
  const ref = useRef(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => { onCloseRef.current = onClose; }, [onClose]);
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') onCloseRef.current(); };
    document.addEventListener('keydown', onKey);
    const first = ref.current?.querySelector('input:not([type="hidden"]),select,textarea')
      || ref.current?.querySelector('button');
    first?.focus();
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-navy-900/50 p-0 sm:items-center sm:p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={ref} role="dialog" aria-modal="true" aria-label={title}
        className={cx('flex max-h-[92vh] w-full flex-col rounded-t-2xl bg-white shadow-xl sm:rounded-2xl', wide ? 'sm:max-w-3xl' : 'sm:max-w-lg')}>
        <header className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <h2 className="text-lg font-semibold text-navy-900">{title}</h2>
          <button type="button" onClick={onClose} className="rounded-md p-1 text-slate-500 hover:bg-slate-100" aria-label="Close"><X className="h-5 w-5" /></button>
        </header>
        <div className="overflow-y-auto px-5 py-4">{children}</div>
        {footer && <footer className="flex flex-wrap justify-end gap-2 border-t border-slate-100 px-5 py-3.5">{footer}</footer>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- Toasts
const ToastCtx = createContext(() => {});
export function ToastProvider({ children }) {
  const [items, setItems] = useState([]);
  const push = useCallback((message, tone = 'ok') => {
    const id = Math.random().toString(36).slice(2);
    setItems((x) => [...x, { id, message, tone }]);
    setTimeout(() => setItems((x) => x.filter((i) => i.id !== id)), 4500);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed bottom-4 right-4 z-[60] flex w-[min(92vw,380px)] flex-col gap-2" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={cx('pointer-events-auto flex items-start gap-2 rounded-lg px-4 py-3 text-[15px] text-white shadow-lg',
            t.tone === 'bad' ? 'bg-bad-600' : t.tone === 'warn' ? 'bg-warn-600' : 'bg-navy-800')}>
            {t.tone === 'bad' ? <XCircle className="mt-0.5 h-4 w-4 shrink-0" /> : <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />}
            <span>{t.message}</span>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);

/** Map an ApiError's field errors into a {field: message} object. */
export function fieldErrors(err) {
  return err?.fields && typeof err.fields === 'object' ? err.fields : {};
}
