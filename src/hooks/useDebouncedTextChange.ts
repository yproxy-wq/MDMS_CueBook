import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';

/** Flush on blur before switching editor targets, using the latest update handler. */
export function useDebouncedTextChange(onChange: (value: string) => void) {
  const changeRef = useRef(onChange);
  useLayoutEffect(() => { changeRef.current = onChange; }, [onChange]);
  const pending = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flush = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (pending.current === null) return;
    const value = pending.current;
    pending.current = null;
    changeRef.current(value);
  }, []);

  const schedule = useCallback((value: string) => {
    pending.current = value;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(flush, 500);
  }, [flush]);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  return { schedule, flush };
}
