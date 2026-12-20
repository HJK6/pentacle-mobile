import { useLayoutEffect, useRef, useState } from 'react';

type AnchorState = {
  turnStart?: number | null;
  base: number;
  baseWall: number;
  floor: number;
};

function sanitizeSeconds(value: number) {
  return Math.max(0, Math.floor(value));
}

export function useFluidWorkingSeconds(anchorSeconds: number | null, turnStart?: number | null): number | null {
  const anchorRef = useRef<AnchorState | null>(null);
  const [shownSeconds, setShownSeconds] = useState<number | null>(() => (
    anchorSeconds === null ? null : sanitizeSeconds(anchorSeconds)
  ));

  useLayoutEffect(() => {
    if (anchorSeconds === null) {
      anchorRef.current = null;
      setShownSeconds(null);
      return;
    }

    const nextBase = sanitizeSeconds(anchorSeconds);
    const now = Date.now();
    const previous = anchorRef.current?.turnStart === turnStart ? anchorRef.current : null;
    const nextFloor = previous === null ? nextBase : Math.max(previous.floor, nextBase);
    const effectiveBase = previous !== null && nextBase < previous.floor - 2 ? previous.floor : nextBase;

    anchorRef.current = {
      turnStart,
      base: effectiveBase,
      baseWall: now,
      floor: nextFloor,
    };
    setShownSeconds(nextFloor);

    const tick = () => {
      const anchor = anchorRef.current;
      if (anchor === null) return;
      const elapsed = Math.floor((Date.now() - anchor.baseWall) / 1000);
      const next = Math.max(anchor.floor, anchor.base + elapsed);
      anchor.floor = next;
      setShownSeconds(next);
    };

    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [anchorSeconds, turnStart]);

  return shownSeconds;
}

export default useFluidWorkingSeconds;
