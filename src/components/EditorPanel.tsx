import React, { useEffect, useRef, useState } from 'react';
import { Maximize2, Minimize2, X } from 'lucide-react';

interface EditorPanelProps {
  isOpen: boolean;
  expanded: boolean;
  focusRequest?: number;
  onToggleExpanded: () => void;
  onClose: () => void;
  children: React.ReactNode;
}

/** Keeps editor drafts and the underlying performance mounted between visits. */
export const EditorPanel: React.FC<EditorPanelProps> = ({
  isOpen, expanded, focusRequest, onToggleExpanded, onClose, children,
}) => {
  const [hasOpened, setHasOpened] = useState(isOpen);
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  if (isOpen && !hasOpened) setHasOpened(true);

  useEffect(() => {
    if (!isOpen) return;
    const origin = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus();
    return () => {
      if (origin?.isConnected) origin.focus({ preventScroll: true });
    };
  }, [isOpen]);

  useEffect(() => {
    if (isOpen) closeRef.current?.focus({ preventScroll: true });
  }, [isOpen, focusRequest]);

  return (
    <div
      id="scenario-editor-panel"
      ref={panelRef}
      role="dialog"
      aria-modal="false"
      aria-labelledby="scenario-editor-title"
      hidden={!isOpen}
      className={`scenario-editor-panel ${expanded ? 'scenario-editor-panel--expanded' : ''}`}
      onKeyDown={event => {
        if (event.key === 'Escape' && !event.nativeEvent.isComposing && !event.defaultPrevented
          && event.target instanceof HTMLElement && panelRef.current?.contains(event.target)
          && event.target.tagName !== 'SELECT') {
          event.stopPropagation();
          event.preventDefault();
          event.target.blur();
          onClose();
        }
      }}
    >
      <div className="scenario-editor-panel__header">
        <h2 id="scenario-editor-title">シナリオ編集</h2>
        <div className="flex items-center gap-2">
          <button type="button" className="editor-context-action" aria-expanded={expanded} onClick={onToggleExpanded}>
            {expanded ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
            {expanded ? '元の幅に戻す' : '広げる'}
          </button>
          <button ref={closeRef} type="button" className="editor-context-action" aria-label="編集を閉じる" onClick={onClose}>
            <X size={16} /> 完了
          </button>
        </div>
      </div>
      <div className="scenario-editor-panel__body">{(isOpen || hasOpened) && children}</div>
    </div>
  );
};
