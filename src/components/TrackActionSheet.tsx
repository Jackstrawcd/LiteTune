import React from "react";
import { X } from "lucide-react";

export interface ActionSheetItem {
  id: string;
  label: string;
  icon: React.ReactNode;
  danger?: boolean;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
}

interface ActionSheetModalProps {
  title: string;
  subtitle?: string;
  items: ActionSheetItem[];
  onClose: () => void;
}

export const ActionSheetModal: React.FC<ActionSheetModalProps> = ({
  title,
  subtitle,
  items,
  onClose,
}) => {
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet-panel" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-handle" aria-hidden="true" />
        <div className="sheet-header">
          <div className="sheet-header-text">
            <div className="sheet-title">{title}</div>
            {subtitle && <div className="sheet-subtitle">{subtitle}</div>}
          </div>
          <button className="btn-icon" onClick={onClose} title="关闭">
            <X size={18} />
          </button>
        </div>

        <div className="sheet-list">
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              disabled={item.disabled}
              className={`sheet-item ${item.danger ? "danger" : ""} ${item.active ? "active" : ""}`}
              onClick={() => {
                onClose();
                item.onClick();
              }}
            >
              <span className="sheet-item-icon">{item.icon}</span>
              <span className="sheet-item-label">{item.label}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
