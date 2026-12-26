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
      className={`app-drag flex h-12 shrink-0 items-center justify-between gap-4 border-b border-white/8 bg-[#0e1016]/95 backdrop-blur-xl ${
        isMacElectron ? 'pr-4 pl-20' : 'px-4'
      }`}
    >
      {/* Brand + left slot */}
      <div className="app-no-drag flex h-8 shrink-0 items-center gap-2.5">
        <div className="flex shrink-0 items-center gap-2">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-[#ff5e3a] to-[#ff9900] shadow-[0_0_18px_rgba(255,94,58,0.35)]">
            <CircleDot className="h-4 w-4 text-white" />
          </div>
          <span className="whitespace-nowrap text-sm font-bold leading-none tracking-tight text-white">
            ScreenCraft
          </span>
        </div>
        {leftExtra}
      </div>

      {/* Interactive 3-step guided workflow stepper (exact 32px uniform height) */}
      <nav
        aria-label="Studio workflow"
        className="app-no-drag hidden h-8 shrink-0 items-center gap-0.5 rounded-full border border-white/10 bg-black/45 p-0.5 md:flex"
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
                className={`flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-xs font-medium leading-none transition active:scale-95 ${
                  isActive
                    ? 'bg-gradient-to-r from-[#ff5e3a] to-[#ff8c1a] text-white shadow-[0_3px_12px_rgba(255,94,58,0.35)]'
                    : isCompleted
                      ? 'text-[#14f195] hover:bg-white/6'
                      : isClickable
                        ? 'text-zinc-300 hover:bg-white/6 hover:text-white'
                        : 'cursor-not-allowed text-zinc-600'
                }`}
              >
                <span
                  className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[10px] font-bold leading-none ${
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

      {/* Right actions (exact 32px uniform row height) */}
      <div className="app-no-drag flex h-8 shrink-0 items-center gap-2">{rightExtra}</div>
    </header>
  );
};
