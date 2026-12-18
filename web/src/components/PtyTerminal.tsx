import { useEffect, useRef } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";

export function PtyTerminal({
  id,
  cwd,
  active,
  onStart,
  onInput,
  onResize,
  register,
}: {
  id: string;
  cwd?: string;
  active: boolean;
  onStart: (id: string, cwd?: string, cols?: number, rows?: number) => void;
  onInput: (id: string, input: string) => void;
  onResize: (id: string, cols: number, rows: number) => void;
  register: (id: string, handlers: { write: (d: string) => void; reset: () => void }) => void;
}) {
  const hostRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!hostRef.current || !active) return;
    const term = new Terminal({
      cursorBlink: true,
      fontSize: 12,
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
      theme: { background: "#141413", foreground: "#E8E7E2", cursor: "#D97757", selectionBackground: "#3a3a36" },
      convertEol: false,
      scrollback: 5000,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(hostRef.current);
    fit.fit();
    register(id, { write: (d) => term.write(d), reset: () => term.reset() });
    onStart(id, cwd, term.cols, term.rows);
    const sub = term.onData((data) => onInput(id, data));
    const sendResize = () => { try { fit.fit(); onResize(id, term.cols, term.rows); } catch {} };
    window.addEventListener("resize", sendResize);
    const ro = new ResizeObserver(() => sendResize());
    ro.observe(hostRef.current);
    // initial resize after paint
    setTimeout(sendResize, 50);
    return () => { sub.dispose(); ro.disconnect(); window.removeEventListener("resize", sendResize); term.dispose(); };
  }, [id, active]);

  return <div className="pty-terminal-host" ref={hostRef} style={{ minHeight: 180, width: "100%" }} />;
}
