import { useEffect, useRef } from 'react';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import type { TerminalPreferences, TerminalSession } from '@shared/types';
import { desktopClient } from '../../services/desktopClient';
import { registerTerminalOutputSink } from '../../stores/useTerminalStore';

interface TerminalViewportProps {
  session: TerminalSession;
  terminalPrefs: TerminalPreferences;
  isActive: boolean;
  clearNonce: number;
}

export function TerminalViewport({
  session,
  terminalPrefs,
  isActive,
  clearNonce,
}: TerminalViewportProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  const lastClearNonceRef = useRef(clearNonce);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }

    const terminal = new Terminal({
      cursorBlink: terminalPrefs.cursorBlink,
      fontSize: terminalPrefs.fontSize,
      fontFamily: terminalPrefs.fontFamily,
      scrollback: terminalPrefs.scrollbackLines,
      convertEol: false,
      theme: {
        background: '#0b0d10',
        foreground: '#e4e4e7',
        cursor: '#38bdf8',
        cursorAccent: '#0b0d10',
        selectionBackground: 'rgba(56, 189, 248, 0.25)',
        black: '#18181b',
        red: '#f87171',
        green: '#4ade80',
        yellow: '#facc15',
        blue: '#60a5fa',
        magenta: '#c084fc',
        cyan: '#22d3ee',
        white: '#f4f4f5',
        brightBlack: '#52525b',
        brightRed: '#fca5a5',
        brightGreen: '#86efac',
        brightYellow: '#fde047',
        brightBlue: '#93c5fd',
        brightMagenta: '#d8b4fe',
        brightCyan: '#67e8f9',
        brightWhite: '#ffffff',
      },
    });

    const fitAddon = new FitAddon();
    terminal.loadAddon(fitAddon);
    terminal.open(container);

    terminalRef.current = terminal;
    fitAddonRef.current = fitAddon;

    const fitIfVisible = () => {
      if (container.clientWidth > 0 && container.clientHeight > 0) {
        try {
          fitAddon.fit();
          desktopClient.terminals.resize(session.id, terminal.cols, terminal.rows);
        } catch {
          // Ignore transient layout measurements during initial mount.
        }
      }
    };

    const dataDisposable = terminal.onData((data) => {
      desktopClient.terminals.write(session.id, data);
    });

    const resizeDisposable = terminal.onResize(({ cols, rows }) => {
      desktopClient.terminals.resize(session.id, cols, rows);
    });

    const unregisterSink = registerTerminalOutputSink(session.id, (chunk) => {
      terminal.write(chunk);
    });

    const observer = new ResizeObserver(() => {
      fitIfVisible();
    });
    observer.observe(container);

    requestAnimationFrame(() => {
      fitIfVisible();
      if (isActive) {
        terminal.focus();
      }
    });

    return () => {
      observer.disconnect();
      unregisterSink();
      dataDisposable.dispose();
      resizeDisposable.dispose();
      terminal.dispose();
      terminalRef.current = null;
      fitAddonRef.current = null;
    };
  }, [session.id]);

  // Apply updated terminal preferences live without restarting the PTY.
  useEffect(() => {
    const terminal = terminalRef.current;
    if (!terminal) {
      return;
    }
    terminal.options.fontSize = terminalPrefs.fontSize;
    terminal.options.fontFamily = terminalPrefs.fontFamily;
    terminal.options.scrollback = terminalPrefs.scrollbackLines;
    terminal.options.cursorBlink = terminalPrefs.cursorBlink;

    const container = containerRef.current;
    if (container && container.clientWidth > 0 && container.clientHeight > 0) {
      fitAddonRef.current?.fit();
    }
  }, [terminalPrefs]);

  // Re-fit and focus when switching back to this tab.
  useEffect(() => {
    if (!isActive) {
      return;
    }
    const frameId = requestAnimationFrame(() => {
      const container = containerRef.current;
      if (container && container.clientWidth > 0 && container.clientHeight > 0) {
        fitAddonRef.current?.fit();
        terminalRef.current?.focus();
      }
    });
    return () => cancelAnimationFrame(frameId);
  }, [isActive]);

  // Clear local xterm buffer when user clicks Clear.
  useEffect(() => {
    if (clearNonce !== lastClearNonceRef.current) {
      lastClearNonceRef.current = clearNonce;
      terminalRef.current?.clear();
    }
  }, [clearNonce]);

  const isEnded = session.status === 'exited' || session.status === 'errored';

  return (
    <div className="flex h-full w-full flex-col">
      {isEnded && (
        <div className="flex items-center justify-between border-b border-amber-500/25 bg-amber-500/10 px-3 py-1.5 text-xs text-amber-200">
          <span>
            Process {session.status === 'errored' ? 'terminated abnormally' : 'exited'} (code{' '}
            {session.exitCode ?? 'unknown'}
            {session.exitSignal !== null ? `, signal ${session.exitSignal}` : ''}). Output remains
            preserved for inspection.
          </span>
        </div>
      )}
      <div
        ref={containerRef}
        className="min-h-0 flex-1 overflow-hidden bg-[#0b0d10] p-2"
      />
    </div>
  );
}
