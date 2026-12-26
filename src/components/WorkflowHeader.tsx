import React from 'react';
import { Check, ChevronRight, CircleDot, Download, SlidersHorizontal } from 'lucide-react';

export type WorkflowStep = 'capture' | 'edit' | 'export';

interface WorkflowHeaderProps {
  activeStep: WorkflowStep;
  hasProject: boolean;
  onSelectStep?: (step: WorkflowStep) => void;
  leftExtra?: React.ReactNode;
  rightExtra?: React.ReactNode;
}

const STEPS: Array<{
  id: WorkflowStep;
  num: string;
  label: string;
  icon: React.ReactNode;
}> = [
  { id: 'capture', num: '1', label: 'Capture', icon: <CircleDot className="h-3.5 w-3.5" /> },
  { id: 'edit', num: '2', label: 'Edit', icon: <SlidersHorizontal className="h-3.5 w-3.5" /> },
  { id: 'export', num: '3', label: 'Export', icon: <Download className="h-3.5 w-3.5" /> },
];

export const WorkflowHeader: React.FC<WorkflowHeaderProps> = ({
  activeStep,
  hasProject,
  onSelectStep,
  leftExtra,
  rightExtra,
}) => {
  const stepIndex = STEPS.findIndex((s) => s.id === activeStep);
  const isMacElectron =
    typeof window !== 'undefined' &&
    Boolean(window.electronAPI) &&
    /mac/i.test(navigator.platform || navigator.userAgent);

  return (
    <header
      className={`app-drag flex h-13 shrink-0 items-center justify-between gap-4 border-b border-white/8 bg-[#0e1016]/95 backdrop-blur-xl ${
        isMacElectron ? 'pr-4 pl-20' : 'px-4'
      }`}
    >
      {/* Brand + left slot */}
      <div className="app-no-drag flex shrink-0 items-center gap-3">
        <div className="flex shrink-0 items-center gap-2">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-[#ff5e3a] to-[#ff9900] shadow-[0_0_20px_rgba(255,94,58,0.35)]">
            <CircleDot className="h-4 w-4 text-white" />
          </div>
          <span className="whitespace-nowrap text-sm font-bold tracking-tight text-white">
            ScreenCraft
          </span>
        </div>
        {leftExtra}
      </div>

      {/* Interactive 3-step guided workflow stepper */}
      <nav
        aria-label="Studio workflow"
        className="app-no-drag hidden shrink-0 items-center gap-1 rounded-full border border-white/8 bg-black/45 p-1 md:flex"
      >
        {STEPS.map((step, idx) => {
          const isActive = step.id === activeStep;
          const isCompleted = idx < stepIndex;
          const isClickable =
            Boolean(onSelectStep) && (step.id === 'capture' || hasProject);

          return (
            <React.Fragment key={step.id}>
              <button
                type="button"
                disabled={!isClickable}
                onClick={() => isClickable && onSelectStep?.(step.id)}
                className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1 text-xs font-medium transition active:scale-95 ${
                  isActive
                    ? 'bg-gradient-to-r from-[#ff5e3a] to-[#ff8c1a] text-white shadow-[0_4px_14px_rgba(255,94,58,0.35)]'
                    : isCompleted
                      ? 'text-[#14f195] hover:bg-white/6'
                      : isClickable
                        ? 'text-zinc-300 hover:bg-white/6 hover:text-white'
                        : 'cursor-not-allowed text-zinc-600'
                }`}
              >
                <span
                  className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[10px] font-bold ${
                    isActive
                      ? 'bg-white/20 text-white'
                      : isCompleted
                        ? 'bg-[#14f195]/20 text-[#14f195]'
                        : 'bg-white/8 text-zinc-400'
                  }`}
                >
                  {isCompleted ? <Check className="h-2.5 w-2.5" /> : step.num}
                </span>
                <span>{step.label}</span>
              </button>
              {idx < STEPS.length - 1 && (
                <ChevronRight className="h-3 w-3 shrink-0 text-zinc-600" />
              )}
            </React.Fragment>
          );
        })}
      </nav>

      {/* Right actions */}
      <div className="app-no-drag flex shrink-0 items-center gap-2">{rightExtra}</div>
    </header>
  );
};
