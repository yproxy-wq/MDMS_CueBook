// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { useModalFocus } from './useModalFocus';
let root: Root;
let host: HTMLDivElement;
let trigger: HTMLButtonElement;
function Harness({ open, close }: { open: boolean; close: () => void }) {
  const ref = useModalFocus(open, close);
  return open ? <div ref={ref} role="dialog" tabIndex={-1}><button>First</button><button>Last</button></div> : null;
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
  trigger = document.createElement('button'); host = document.createElement('div'); document.body.append(trigger, host);
  trigger.focus(); root = createRoot(host);
});
afterEach(async () => { await act(() => root.unmount()); trigger.remove(); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
it('confines Tab and Shift+Tab, closes on Escape and restores the initiating button', async () => {
  const close = vi.fn();
  await act(() => root.render(<Harness open close={close} />));
  const panel = host.querySelector('[role="dialog"]') as HTMLElement;
  const [first, last] = Array.from(panel.querySelectorAll('button'));
  expect(document.activeElement).toBe(panel);
  last.focus(); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
  expect(document.activeElement).toBe(first);
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }));
  expect(document.activeElement).toBe(last);
  trigger.focus(); expect(document.activeElement).toBe(panel);
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  expect(close).toHaveBeenCalledTimes(1);
  await act(() => root.render(<Harness open={false} close={close} />));
  expect(document.activeElement).toBe(trigger);
});


it('lets a nested dialog own focus and Escape, then restores the underlying trigger', async () => {
  const outerClose = vi.fn(); const innerClose = vi.fn();
  function Nested({ inner }: { inner: boolean }) {
    const outerRef = useModalFocus(true, outerClose);
    const innerRef = useModalFocus(inner, innerClose);
    return <><div ref={outerRef} role="dialog" tabIndex={-1}><button>ログインする</button></div>
      {inner && <div ref={innerRef} role="dialog" tabIndex={-1}><button>AGREE &amp; SIGN IN</button><button>CANCEL</button></div>}</>;
  }
  await act(() => root.render(<Nested inner={false} />));
  const login = host.querySelector('button')!;
  login.focus();
  await act(() => root.render(<Nested inner />));
  const dialogs = host.querySelectorAll<HTMLElement>('[role="dialog"]');
  expect(document.activeElement).toBe(dialogs[1]);
  const agree = dialogs[1].querySelector('button')!;
  agree.focus(); expect(document.activeElement).toBe(agree);
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  expect(innerClose).toHaveBeenCalledOnce(); expect(outerClose).not.toHaveBeenCalled();
  await act(() => root.render(<Nested inner={false} />));
  expect(document.activeElement).toBe(login);
});
