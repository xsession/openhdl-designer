import { useCallback, useRef, useState } from "react";

/** Undo and redo for a value. Changes that follow each other within `mergeMs` count as one step (typing). */
export function useHistory<T>(initial: () => T, mergeMs = 700) {
  const [state, setState] = useState(() => ({ past: [] as T[], present: initial(), future: [] as T[] }));
  const last = useRef(0);

  const set = useCallback((next: T | ((current: T) => T)) => {
    setState((s) => {
      const value = typeof next === "function" ? (next as (current: T) => T)(s.present) : next;
      if (value === s.present) return s;
      const now = Date.now();
      const merge = now - last.current < mergeMs && s.past.length > 0;
      last.current = now;
      return { past: merge ? s.past : [...s.past.slice(-99), s.present], present: value, future: [] };
    });
  }, [mergeMs]);
  const reset = useCallback((value: T) => { last.current = 0; setState({ past: [], present: value, future: [] }); }, []);
  const undo = useCallback(() => { last.current = 0; setState((s) => s.past.length ? { past: s.past.slice(0, -1), present: s.past[s.past.length - 1], future: [s.present, ...s.future] } : s); }, []);
  const redo = useCallback(() => { last.current = 0; setState((s) => s.future.length ? { past: [...s.past, s.present], present: s.future[0], future: s.future.slice(1) } : s); }, []);

  return { value: state.present, set, reset, undo, redo, canUndo: state.past.length > 0, canRedo: state.future.length > 0 };
}
