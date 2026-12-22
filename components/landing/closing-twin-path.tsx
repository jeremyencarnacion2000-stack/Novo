"use client";

import { useEffect, type RefObject } from "react";
import { motion, useMotionValue, useTransform, type MotionValue } from "framer-motion";

type Box = Pick<DOMRectReadOnly, "left" | "top" | "width" | "height">;

export function closingPathGeometry(surface: Box, button: Box, twin: Box) {
  const vertical = twin.top >= button.top + button.height;
  const startX = button.left - surface.left + button.width + (vertical ? -18 : 2);
  const startY = button.top - surface.top + button.height * (vertical ? 1 : 0.5) + (vertical ? 2 : 0);
  const endX = twin.left - surface.left + twin.width * (vertical ? 0.24 : 0.16);
  const endY = twin.top - surface.top + twin.height * (vertical ? 0.24 : 0.61);
  const reach = Math.max(22, (endX - startX) * 0.31);
  const firstY = startY + (vertical ? 24 : Math.min(36, reach));
  const lastY = endY + (vertical ? -11 : Math.min(44, reach));
  const d = `M ${startX} ${startY} C ${startX + reach} ${firstY}, ${endX - reach} ${lastY}, ${endX} ${endY}`;
  return { d, endX, endY };
}

export function ClosingTwinPath({
  progress,
  reduceMotion,
  surfaceRef,
  buttonRef,
  twinRef,
}: {
  progress: MotionValue<number>;
  reduceMotion: boolean | null;
  surfaceRef: RefObject<HTMLDivElement | null>;
  buttonRef: RefObject<HTMLAnchorElement | null>;
  twinRef: RefObject<HTMLElement | null>;
}) {
  const d = useMotionValue("");
  const endX = useMotionValue(0);
  const endY = useMotionValue(0);
  const pathLength = useTransform(progress, [0.12, 0.72], [0, 1]);
  const dashOffset = useTransform(pathLength, [0, 1], [1, 0]);
  const dashArray = useTransform(pathLength, (length) => length >= 0.995 ? "none" : "1 1");
  const guideOpacity = useTransform(progress, [0.06, 0.3], [0, 0.24]);
  const arrival = useTransform(progress, [0.72, 0.8], [0, 1]);

  useEffect(() => {
    const surface = surfaceRef.current;
    const button = buttonRef.current;
    const twin = twinRef.current;
    if (!surface || !button || !twin) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const bounds = surface.getBoundingClientRect();
      const pose = closingPathGeometry(
        { left: bounds.left + surface.clientLeft, top: bounds.top + surface.clientTop, width: bounds.width, height: bounds.height },
        button.getBoundingClientRect(),
        twin.getBoundingClientRect(),
      );
      d.set(pose.d);
      endX.set(pose.endX);
      endY.set(pose.endY);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    const observer = new ResizeObserver(schedule);
    [surface, button, twin].forEach((element) => observer.observe(element));
    const unsubscribe = progress.on("change", schedule);
    measure();
    return () => {
      observer.disconnect();
      unsubscribe();
      cancelAnimationFrame(frame);
    };
  }, [surfaceRef, buttonRef, twinRef, d, endX, endY, progress]);

  return (
    <svg
      data-testid="landing-closing-twin-path"
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-[4] h-full w-full"
    >
      <motion.path
        d={d}
        fill="none"
        stroke="var(--landing-route)"
        strokeWidth="1.4"
        strokeDasharray="2 5"
        strokeLinecap="round"
        style={reduceMotion ? { opacity: 0.24 } : { opacity: guideOpacity }}
      />
      <motion.path
        d={d}
        fill="none"
        stroke="var(--landing-route)"
        strokeWidth="2"
        strokeLinecap="round"
        pathLength={1}
        style={{
          strokeDasharray: reduceMotion ? "none" : dashArray,
          strokeDashoffset: reduceMotion ? 0 : dashOffset,
          opacity: 0.88,
        }}
      />
      <motion.circle cx={endX} cy={endY} r="4" fill="var(--landing-route)" style={reduceMotion ? undefined : { opacity: arrival }} />
    </svg>
  );
}
