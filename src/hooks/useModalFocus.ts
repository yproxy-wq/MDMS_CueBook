import { useEffect, useRef } from 'react';

const focusStack: HTMLElement[] = [];

/** Keyboard behavior only; the modal's content and control handlers stay intact. */
export function useModalFocus(isOpen: boolean, onClose: () => void, fallbackFocusSelector?: string) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; }, [onClose]);
  useEffect(() => {
    if (!isOpen) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const panel = ref.current;
    if (!panel) return;
    const focusable = () => Array.from(panel.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex="0"]')).filter(el => !el.closest('[hidden]') && el.getClientRects().length > 0);
    focusStack.push(panel);
    panel.focus();
    const isTop = () => focusStack[focusStack.length - 1] === panel;
    const handleKey = (event: KeyboardEvent) => {
      if (!isTop()) return;
      if (event.key === 'Escape') {
        event.preventDefault(); event.stopPropagation(); close.current();
      } else if (event.key === 'Tab') {
        const controls = focusable();
        const first = controls[0], last = controls[controls.length - 1];
        if (!first) { event.preventDefault(); panel.focus(); }
        else if (event.shiftKey && (document.activeElement === first || document.activeElement === panel)) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && (document.activeElement === last || document.activeElement === panel)) { event.preventDefault(); first.focus(); }
      }
    };
    const keepFocus = (event: FocusEvent) => {
      if (isTop() && event.target instanceof Node && !panel.contains(event.target)) panel.focus();
    };
    document.addEventListener('keydown', handleKey, true);
    document.addEventListener('focusin', keepFocus);
    return () => {
      document.removeEventListener('keydown', handleKey, true);
      document.removeEventListener('focusin', keepFocus);
      const index = focusStack.lastIndexOf(panel);
      const wasTop = isTop();
      if (index >= 0) focusStack.splice(index, 1);
      if (!wasTop) return;
      if (previous?.isConnected) previous.focus();
      else if (fallbackFocusSelector) document.querySelector<HTMLElement>(fallbackFocusSelector)?.focus();
    };
  }, [isOpen, fallbackFocusSelector]);
  return ref;
}
