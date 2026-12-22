import { placeSceneTwin, scenePerspectiveProgress, sceneProgress } from "@/components/landing/opening-scene-motion";

const viewport = { width: 1360, height: 720, twinWidth: 420 };
const frame = { left: 665, top: 850, width: 605, height: 440 };

describe("opening scene geometry", () => {
  it("clamps native scroll and gives short layouts a finite progress", () => {
    expect(sceneProgress(-50, 900)).toBe(0);
    expect(sceneProgress(450, 900)).toBe(0.5);
    expect(sceneProgress(950, 900)).toBe(1);
    expect(sceneProgress(0, 0)).toBe(0);
    expect(sceneProgress(2, -50)).toBe(1);
  });

  it("preserves the initial Twin position before the frame enters", () => {
    expect(placeSceneTwin({ ...viewport, frame })).toEqual({
      x: viewport.width * 0.825 - viewport.twinWidth / 2,
      y: viewport.height * 0.48 - viewport.twinWidth / 2,
      scale: 1,
    });
  });

  it("continues lowering the viewpoint after the hero and sticky viewport releases", () => {
    const perspective = (distance: number) => scenePerspectiveProgress(distance, 390, 1050, 675);
    expect(perspective(0)).toBe(0);
    expect(perspective(590)).toBeGreaterThan(perspective(390));
    expect(perspective(1160)).toBeGreaterThan(perspective(1050));
    expect(perspective(1500)).toBeCloseTo(1);

    const samples = Array.from({ length: 151 }, (_, index) => perspective(index * 10));
    for (let index = 1; index < samples.length; index++) {
      expect(samples[index] - samples[index - 1]).toBeGreaterThanOrEqual(0);
      expect(samples[index] - samples[index - 1]).toBeLessThan(0.025);
    }
  });

  it("keeps a single continuous path as the incoming frame moves past the horizon", () => {
    const samples = Array.from({ length: 91 }, (_, index) =>
      placeSceneTwin({ ...viewport, frame: { ...frame, top: 850 - index * 10 } }),
    );
    for (let index = 1; index < samples.length; index++) {
      const previous = samples[index - 1];
      const next = samples[index];
      expect(Math.hypot(next.x - previous.x, next.y - previous.y)).toBeLessThan(16);
      expect(next.scale).toBeGreaterThan(0.65);
    }
  });

  it("settles on the new frame and returns to the same coordinates when scrolling backward", () => {
    const landedFrame = { ...frame, top: 120 };
    const landed = placeSceneTwin({ ...viewport, frame: landedFrame });
    expect(landed.x + viewport.twinWidth / 2).toBeCloseTo(landedFrame.left + landedFrame.width * 0.57);
    expect(landed.y + viewport.twinWidth / 2).toBeCloseTo(landedFrame.top + landedFrame.height * 0.47);
    expect(landed.scale).toBeCloseTo(0.88);
    const halfway = { ...frame, top: 400 };
    expect(placeSceneTwin({ ...viewport, frame: halfway })).toEqual(
      placeSceneTwin({ ...viewport, frame: { ...halfway } }),
    );
  });
});
