import React from 'react';
import { useEscapeKey } from '../utils/motion.ts';
import { CloseIcon } from './Icons.tsx';

interface RadioSheetOption {
  id: string;
  label: string;
  meta?: string;
}

interface RadioSheetModalProps {
  open: boolean;
  title: string;
  options: RadioSheetOption[];
  selectedId: string;
  onSelect: (id: string) => void;
  onClose: () => void;
}

export const RadioSheetModal: React.FC<RadioSheetModalProps> = ({
  open,
  title,
  options,
  selectedId,
  onSelect,
  onClose
}) => {
  useEscapeKey(open, onClose);

  if (!open) return null;

  return (
    <div className="sheet-backdrop" onClick={onClose} role="presentation">
      <div
        className="sheet-card"
        role="dialog"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sheet-head">
          <span>{title}</span>
          <button type="button" className="btn-ghost" style={{ height: 28, padding: '0 8px' }} onClick={onClose}>
            <CloseIcon size={14} />
          </button>
        </div>

        <div className="sheet-list">
          {options.map((opt) => {
            const isChecked = opt.id === selectedId;
            return (
              <button
                key={opt.id}
                type="button"
                className="sheet-option"
                onClick={() => {
                  onSelect(opt.id);
                  onClose();
                }}
              >
                <span>
                  {opt.label}
                  {opt.meta ? (
                    <span style={{ display: 'block', fontSize: 11, color: '#9ca3af', marginTop: 2 }}>{opt.meta}</span>
                  ) : null}
                </span>
                <span className={`radio-ring ${isChecked ? 'is-checked' : ''}`} />
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
