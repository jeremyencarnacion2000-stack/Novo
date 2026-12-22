"use client";

import { useEffect, type RefObject } from "react";
import { useMotionValue } from "framer-motion";

export function sceneProgress(distance: number, travel: number) {
  return Math.max(0, Math.min(1, distance / Math.max(1, travel)));
}

export function scenePerspectiveProgress(
  distance: number,
  introTravel: number,
  pinnedTravel: number,
  viewportHeight: number,
) {
  // The scenery can still move while its sticky viewport leaves the screen.
  const cameraTravel = Math.max(0, pinnedTravel) + viewportHeight * 0.42;
  const release = Math.max(0, Math.min(introTravel, pinnedTravel));
  const whole = sceneProgress(distance, cameraTravel);
  const descent = sceneProgress(distance - release, cameraTravel - release);
  return 0.35 * whole * (2 - whole) + 0.65 * descent * descent * (3 - 2 * descent);
}

export function placeSceneTwin({
  width, height, twinWidth, frame,
}: {
  width: number;
  height: number;
  twinWidth: number;
  frame: { left: number; top: number; width: number; height: number };
}) {
  const entry = sceneProgress(height * 0.92 - frame.top, height * 0.61);
  const blend = entry * entry * (3 - 2 * entry);
  const fromX = width * 0.825;
  const fromY = height * 0.48;
  const toX = frame.left + frame.width * 0.57;
  const toY = Math.max(height * 0.21, Math.min(height * 0.78, frame.top + frame.height * 0.47));
  const toScale = Math.min(0.88, frame.width * 0.69 / twinWidth);
  return {
    x: fromX + (toX - fromX) * blend - twinWidth / 2,
    y: fromY + (toY - fromY) * blend - twinWidth / 2,
    scale: 1 + (toScale - 1) * blend,
  };
}

export function useOpeningSceneMotion(
  sceneRef: RefObject<HTMLDivElement | null>,
  viewportRef: RefObject<HTMLDivElement | null>,
  introRef: RefObject<HTMLDivElement | null>,
  frameRef: RefObject<HTMLDivElement | null>,
  twinRef: RefObject<HTMLDivElement | null>,
  scrollRef: RefObject<HTMLDivElement | null>,
  reduced: boolean,
) {
  const progress = useMotionValue(0);
  const perspective = useMotionValue(0);
  const introProgress = useMotionValue(0);
  const signalsProgress = useMotionValue(0);
  const twinX = useMotionValue(0);
  const twinY = useMotionValue(0);
  const twinScale = useMotionValue(1);

  useEffect(() => {
    const scene = sceneRef.current;
    const viewport = viewportRef.current;
    const intro = introRef.current;
    const frame = frameRef.current;
    const twin = twinRef.current;
    const scroll = scrollRef.current;
    if (reduced || !scene || !viewport || !intro || !frame || !twin || !scroll) return;

    let request = 0;
    const update = () => {
      request = 0;
      const area = viewport.getBoundingClientRect();
      const distance = Math.max(0, scroll.getBoundingClientRect().top) - scene.getBoundingClientRect().top;
      const introTravel = intro.offsetHeight - area.height;
      const pinnedTravel = scene.offsetHeight - area.height;
      progress.set(sceneProgress(distance, pinnedTravel));
      perspective.set(scenePerspectiveProgress(distance, introTravel, pinnedTravel, area.height));
      introProgress.set(sceneProgress(distance, introTravel));
      signalsProgress.set(sceneProgress(distance, introTravel + area.height * 0.46));

      // The foreground panel is a target for the same object painted behind it.
      // Position comes from the rendered geometry, including through a resize.
      if (twin.offsetWidth && frame.offsetWidth) {
        const panel = frame.getBoundingClientRect();
        const pose = placeSceneTwin({
          width: area.width,
          height: area.height,
          twinWidth: twin.offsetWidth,
          frame: { left: panel.left - area.left, top: panel.top - area.top, width: panel.width, height: panel.height },
        });
        twinX.set(pose.x);
        twinY.set(pose.y);
        twinScale.set(pose.scale);
        if (!twin.dataset.positioned) twin.dataset.positioned = "true";
      } else if (twin.dataset.positioned) {
        delete twin.dataset.positioned;
        twinX.set(0);
        twinY.set(0);
        twinScale.set(1);
      }
    };
    const schedule = () => {
      if (!request) request = requestAnimationFrame(update);
    };

    // Native, keyboard, anchor and Lenis scroll all feed the same scene.
    scroll.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    const observer = new ResizeObserver(schedule);
    [scene, viewport, frame].forEach((element) => observer.observe(element));
    update();
    return () => {
      cancelAnimationFrame(request);
      observer.disconnect();
      delete twin.dataset.positioned;
      scroll.removeEventListener("scroll", schedule);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
    };
  }, [sceneRef, viewportRef, introRef, frameRef, twinRef, scrollRef, reduced, progress, perspective, introProgress, signalsProgress, twinX, twinY, twinScale]);

  return { progress, perspective, introProgress, signalsProgress, twinX, twinY, twinScale };
}
