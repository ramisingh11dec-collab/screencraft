import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Command, Search, X } from 'lucide-react';

export interface PaletteCommand {
  id: string;
  label: string;
  category: string;
  shortcut?: string;
  keywords?: string;
  run: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  commands: PaletteCommand[];
  onClose: () => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  commands,
  onClose,
}) => {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
      setTimeout(() => inputRef.current?.focus(), 20);
      const onEsc = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          onClose();
        }
      };
      window.addEventListener('keydown', onEsc);
      return () => window.removeEventListener('keydown', onEsc);
    }
    return undefined;
  }, [open, onClose]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands;
    return commands.filter(
      (c) =>
        c.label.toLowerCase().includes(q) ||
        c.category.toLowerCase().includes(q) ||
        (c.keywords ?? '').toLowerCase().includes(q),
    );
  }, [commands, query]);

  useEffect(() => {
    if (activeIndex >= filtered.length) {
      setActiveIndex(Math.max(0, filtered.length - 1));
    }
  }, [filtered.length, activeIndex]);

  if (!open) return null;

  const execute = (cmd?: PaletteCommand) => {
    if (!cmd) return;
    onClose();
    cmd.run();
  };

  return (
    <div
      data-testid="command-palette"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/65 pt-20 backdrop-blur-sm"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg overflow-hidden rounded-2xl border border-white/15 bg-[#12151f]/98 shadow-[0_28px_80px_rgba(0,0,0,0.85)] backdrop-blur-2xl"
      >
        <div className="flex items-center gap-2.5 border-b border-white/10 px-4 py-3">
          <Search className="h-4 w-4 text-zinc-400" />
          <input
            ref={inputRef}
            data-testid="command-palette-input"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Escape') {
                onClose();
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActiveIndex((i) => Math.min(filtered.length - 1, i + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActiveIndex((i) => Math.max(0, i - 1));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                execute(filtered[activeIndex]);
              }
            }}
            placeholder="Type a command (loupe, fillers, split, captions, screenshot, macbook…)"
            className="flex-1 bg-transparent text-sm text-white placeholder-zinc-500 outline-none"
          />
          <button
            onClick={onClose}
            className="rounded-lg p-1 text-zinc-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-80 overflow-y-auto p-1.5">
          {filtered.length === 0 ? (
            <div className="px-4 py-8 text-center text-xs text-zinc-500">
              No matching Studio commands
            </div>
          ) : (
            filtered.map((cmd, idx) => (
              <button
                key={cmd.id}
                data-command-id={cmd.id}
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() => execute(cmd)}
                className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-xs transition ${
                  idx === activeIndex
                    ? 'bg-gradient-to-r from-[#ff5e3a]/28 to-[#ff8c1a]/18 text-white ring-1 ring-[#ff5e3a]/50'
                    : 'text-zinc-300 hover:bg-white/6'
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <span className="rounded-md bg-white/8 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                    {cmd.category}
                  </span>
                  <span className="font-semibold">{cmd.label}</span>
                </div>
                {cmd.shortcut && (
                  <kbd className="rounded-md border border-white/15 bg-black/50 px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">
                    {cmd.shortcut}
                  </kbd>
                )}
              </button>
            ))
          )}
        </div>

        <div className="flex items-center justify-between border-t border-white/8 bg-black/30 px-4 py-2 text-[10px] text-zinc-500">
          <span className="flex items-center gap-1">
            <Command className="h-3 w-3" />K to open anywhere
          </span>
          <span>↑↓ Navigate · ↵ Run · Esc Close</span>
        </div>
      </div>
    </div>
  );
};
