import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';

/** Load data from a GET endpoint; re-runs when the url or params change. */
export function useApi(url, params, { skip = false } = {}) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(!skip);
  const key = JSON.stringify(params || {});
  const seq = useRef(0);

  const load = useCallback(async () => {
    if (skip || !url) return;
    const mine = ++seq.current;
    setLoading(true);
    try {
      const d = await api.get(url, params);
      if (mine === seq.current) { setData(d); setError(null); }
    } catch (e) {
      if (mine === seq.current) setError(e);
    } finally {
      if (mine === seq.current) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, key, skip]);

  useEffect(() => { load(); }, [load]);
  return { data, error, loading, reload: load, setData };
}

/** Debounce a changing value (for search boxes). */
export function useDebounced(value, ms = 300) {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}
