import React, { useRef, useState } from "react";
import { X } from "lucide-react";
import { useBackHandler } from "../services/backHandler";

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
  const dragStartY = useRef<number | null>(null);
  const [dragY, setDragY] = useState(0);

  // Android system Back gesture dismisses the bottom sheet first
  useBackHandler(true, onClose, 100);

  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length !== 1) return;
    dragStartY.current = e.touches[0].clientY;
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (dragStartY.current === null || e.touches.length !== 1) return;
    const dy = e.touches[0].clientY - dragStartY.current;
    if (dy > 0) {
      setDragY(Math.min(240, dy));
    }
  };

  const handleTouchEnd = () => {
    if (dragY > 72) {
      onClose();
    } else {
      setDragY(0);
    }
    dragStartY.current = null;
  };

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div
        className="sheet-panel"
        onClick={(e) => e.stopPropagation()}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
        style={
          dragY > 0
            ? {
                transform: `translateY(${dragY}px)`,
                transition: "none",
              }
            : undefined
        }
      >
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
