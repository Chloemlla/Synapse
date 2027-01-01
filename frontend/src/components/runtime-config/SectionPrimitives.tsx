import React from 'react';
import { useReducedMotion } from 'framer-motion';
import { FaSync } from 'react-icons/fa';
import CollapsibleSection from '../env-manager/CollapsibleSection';
import { StudioLoadingState } from '../studioFeedback';
import { studioPrimaryButtonClassName } from '../studioTheme';

export function SectionCard(props: {
  sectionKey: string;
  title: string;
  description: string;
  isOpen: boolean;
  loading: boolean;
  onToggle: () => void;
  onRefresh: () => void;
  children: React.ReactNode;
}) {
  const { sectionKey, title, description, isOpen, loading, onToggle, onRefresh, children } = props;
  const prefersReducedMotion = useReducedMotion();

  // 分组卡统一走 env-manager 的共享折叠层（FD-054），不再手写一遍面/头/身三段样式。
  return (
    <CollapsibleSection
      sectionKey={sectionKey}
      title={title}
      description={description}
      isOpen={isOpen}
      onToggle={onToggle}
      prefersReducedMotion={prefersReducedMotion}
      headerRight={
        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className={studioPrimaryButtonClassName}
        >
          <FaSync className={loading ? 'animate-spin' : ''} />
          刷新
        </button>
      }
    >
      {loading ? (
        <StudioLoadingState text="加载中..." minHeightClassName="min-h-[160px]" />
      ) : children}
    </CollapsibleSection>
  );
}

export function FieldLabel(props: { label: string; htmlFor?: string; hint?: string }) {
  const { label, hint, htmlFor } = props;

  return (
    <div className="mb-1 flex items-center justify-between gap-3">
      {htmlFor ? (
        <label htmlFor={htmlFor} className="text-sm font-medium text-slate-700">{label}</label>
      ) : (
        <span className="text-sm font-medium text-slate-700">{label}</span>
      )}
      {hint ? <span className="min-w-0 truncate text-xs text-slate-400">{hint}</span> : null}
    </div>
  );
}

export function UpdatedAt(props: { value?: string }) {
  return (
    <div className="text-xs text-slate-500">
      最后更新时间：{props.value ? new Date(props.value).toLocaleString() : '-'}
    </div>
  );
}
