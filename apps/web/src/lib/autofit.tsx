// Keeps a drawing fitted while the panes around it change, until the user moves or zooms it.
import { useEffect, useRef } from "react";
import { useNodesInitialized, useReactFlow, useStore, type FitViewOptions } from "@xyflow/react";

/** The tool bar lies over the top of the drawing. */
export const FIT: FitViewOptions = { padding: { top: "58px", left: "24px", right: "24px", bottom: "24px" } };

/** Fits when the subject changes, and again after a change of size while the last fitted view is still shown. */
export function AutoFit({ subject }: { subject: string }) {
  const flow = useReactFlow(), ready = useNodesInitialized();
  const width = useStore((s) => s.width), height = useStore((s) => s.height);
  const last = useRef<{ x: number; y: number; zoom: number }>(undefined);
  const fit = async () => { await flow.fitView(FIT); last.current = flow.getViewport(); };
  useEffect(() => { if (!ready) return; const t = setTimeout(() => void fit(), 60); return () => clearTimeout(t); }, [subject, ready]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const now = flow.getViewport(), then = last.current;
    if (then && Math.abs(now.x - then.x) < 0.5 && Math.abs(now.y - then.y) < 0.5 && Math.abs(now.zoom - then.zoom) < 1e-4) void fit();
  }, [width, height]);   // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}
