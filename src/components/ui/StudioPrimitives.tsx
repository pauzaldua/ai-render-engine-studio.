import React, { useState } from 'react';
import { ChevronDown } from 'lucide-react';

interface StudioSwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  description?: string;
  disabled?: boolean;
  size?: 'sm' | 'md';
  testId?: string;
}

export const StudioSwitch: React.FC<StudioSwitchProps> = ({
  checked,
  onChange,
  label,
  description,
  disabled = false,
  size = 'md',
  testId,
}) => {
  const trackCls = size === 'sm' ? 'w-7 h-4' : 'w-8 h-[18px]';
  const thumbCls = size === 'sm' ? 'w-3 h-3' : 'w-3.5 h-3.5';
  const translateCls =
    size === 'sm'
      ? checked
        ? 'translate-x-[13px]'
        : 'translate-x-[2px]'
      : checked
        ? 'translate-x-[15px]'
        : 'translate-x-[2px]';

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      data-testid={testId}
      disabled={disabled}
      onClick={() => !disabled && onChange(!checked)}
      className={`w-full flex items-center justify-between gap-3 text-left group transition-opacity ${
        disabled ? 'opacity-45 cursor-not-allowed' : 'cursor-pointer'
      }`}
    >
      <div className="min-w-0 flex-1">
        <div
          className={`${
            size === 'sm' ? 'text-[11.5px]' : 'text-[12px]'
          } font-medium text-[#111827] group-hover:text-[#000000] transition-colors leading-snug`}
        >
          {label}
        </div>
        {description && (
          <div className="text-[11px] text-[#667085] leading-snug mt-0.5">
            {description}
          </div>
        )}
      </div>
      <span
        aria-hidden="true"
        className={`${trackCls} shrink-0 rounded-full relative inline-flex items-center transition-colors duration-150 ${
          checked
            ? 'bg-[#1D4ED8]'
            : 'bg-[#D0D5DD] group-hover:bg-[#98A2B3]'
        }`}
      >
        <span
          className={`${thumbCls} rounded-full bg-white shadow-xs transition-transform duration-150 ${translateCls}`}
        />
      </span>
    </button>
  );
};

interface StudioSliderProps {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  prefix?: string;
  suffix?: string;
  decimals?: number;
  onChange: (value: number) => void;
}

export const StudioSlider: React.FC<StudioSliderProps> = ({
  id,
  label,
  value,
  min,
  max,
  step = 1,
  prefix = '',
  suffix = '',
  decimals = 0,
  onChange,
}) => {
  const pct = max > min ? Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100)) : 0;
  const formatted = decimals > 0 ? value.toFixed(decimals) : String(value);

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={id} className="text-[11.5px] font-medium text-[#475467]">
          {label}
        </label>
        <span className="font-mono tabular-nums text-[11px] font-medium text-[#111827]">
          {prefix}
          {formatted}
          {suffix}
        </span>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        style={{ '--slider-pct': `${pct}%` } as React.CSSProperties}
        onChange={(e) => onChange(Number(e.target.value))}
        className="vfb-slider w-full block"
      />
    </div>
  );
};

interface StudioAccordionProps {
  title: string;
  icon?: React.ReactNode;
  summary?: React.ReactNode;
  defaultOpen?: boolean;
  open?: boolean;
  onToggle?: (next: boolean) => void;
  rightSlot?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  testId?: string;
}

export const StudioAccordion: React.FC<StudioAccordionProps> = ({
  title,
  icon,
  summary,
  defaultOpen = true,
  open: controlledOpen,
  onToggle,
  rightSlot,
  children,
  className = '',
  testId,
}) => {
  const [internalOpen, setInternalOpen] = useState(defaultOpen);
  const isOpen = controlledOpen !== undefined ? controlledOpen : internalOpen;

  const toggle = () => {
    const next = !isOpen;
    if (controlledOpen === undefined) {
      setInternalOpen(next);
    }
    onToggle?.(next);
  };

  return (
    <section
      data-testid={testId}
      className={`border-b border-[#EEF0F4] last:border-b-0 ${className}`}
    >
      <div className="flex items-center justify-between gap-2 py-2.5">
        <button
          type="button"
          onClick={toggle}
          aria-expanded={isOpen}
          className="flex-1 min-w-0 flex items-center gap-2 text-left group cursor-pointer focus:outline-none"
        >
          <ChevronDown
            className={`w-3.5 h-3.5 text-[#667085] group-hover:text-[#111827] shrink-0 transition-transform duration-150 ${
              isOpen ? 'rotate-0' : '-rotate-90'
            }`}
            aria-hidden="true"
          />
          {icon && (
            <span className="text-[#475467] group-hover:text-[#1D4ED8] transition-colors shrink-0">
              {icon}
            </span>
          )}
          <span className="text-[12px] font-semibold text-[#111827] truncate">
            {title}
          </span>
          {!isOpen && summary && (
            <span className="ml-auto pl-2 text-[10.5px] font-mono tabular-nums text-[#667085] truncate max-w-[130px]">
              {summary}
            </span>
          )}
        </button>
        {rightSlot && <div className="shrink-0 flex items-center">{rightSlot}</div>}
      </div>

      {isOpen && <div className="pb-4 pt-0.5 space-y-3">{children}</div>}
    </section>
  );
};

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  icon?: React.ReactNode;
  title?: string;
  testId?: string;
  disabled?: boolean;
}

interface StudioSegmentedControlProps<T extends string> {
  options: Array<SegmentedOption<T>>;
  value: T;
  onChange: (value: T) => void;
  ariaLabel: string;
  size?: 'xs' | 'sm';
  fullWidth?: boolean;
  accentActive?: boolean;
  wrap?: boolean;
  disabled?: boolean;
}

export function StudioSegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  size = 'sm',
  fullWidth = false,
  accentActive = false,
  wrap = false,
  disabled = false,
}: StudioSegmentedControlProps<T>) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={`${fullWidth ? (wrap ? 'flex flex-wrap w-full' : 'flex w-full') : 'inline-flex'} items-center gap-0.5 p-0.5 rounded-md bg-[#F1F3F6] border border-[#E2E6EC] ${
        disabled ? 'opacity-50' : ''
      }`}
    >
      {options.map((opt) => {
        const isActive = opt.value === value;
        const isDisabled = disabled || Boolean(opt.disabled);
        return (
          <button
            key={opt.value}
            type="button"
            disabled={isDisabled}
            data-testid={opt.testId}
            title={opt.title ?? opt.label}
            onClick={() => !isDisabled && onChange(opt.value)}
            className={`${fullWidth ? 'flex-1 justify-center' : ''} ${
              size === 'xs' ? 'h-6 px-2 text-[11px]' : 'h-7 px-2.5 text-[11.5px]'
            } font-medium rounded-[5px] flex items-center gap-1.5 whitespace-nowrap transition-all duration-150 ${
              isDisabled ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer'
            } ${
              isActive
                ? accentActive
                  ? 'bg-[#FFFFFF] text-[#1D4ED8] shadow-[0_1px_2px_rgba(17,24,39,0.08)] ring-1 ring-[#1D4ED8]/25 font-semibold'
                  : 'bg-[#FFFFFF] text-[#111827] shadow-[0_1px_2px_rgba(17,24,39,0.08)] ring-1 ring-[#D0D5DD] font-semibold'
                : 'text-[#475467] hover:text-[#111827]'
            }`}
          >
            {opt.icon}
            <span>{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}
