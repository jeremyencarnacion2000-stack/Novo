import { closingPathGeometry } from "@/components/landing/closing-twin-path";

const surface = { left: 64, top: 100, width: 1236, height: 580 };
const button = { left: 128, top: 395, width: 160, height: 48 };
const twin = { left: 870, top: 145, width: 380, height: 380 };

it("connects to the actual right edge of the signup button on desktop", () => {
  const curve = closingPathGeometry(surface, button, twin);
  expect(curve.d).toMatch(/^M 226 319 C/);
  expect(curve.endX).toBeCloseTo(twin.left - surface.left + twin.width * 0.16);
  expect(curve.endY).toBeCloseTo(twin.top - surface.top + twin.height * 0.61);
});

it("runs from underneath the button when the Twin is stacked on mobile", () => {
  const narrowSurface = { left: 24, top: 90, width: 342, height: 640 };
  const narrowButton = { left: 48, top: 369, width: 151, height: 48 };
  const narrowTwin = { left: 150, top: 450, width: 192, height: 192 };
  const curve = closingPathGeometry(narrowSurface, narrowButton, narrowTwin);
  expect(curve.d).toMatch(/^M 157 329 C/);
  expect(curve.endY).toBeCloseTo(narrowTwin.top - narrowSurface.top + narrowTwin.height * 0.24);
});

it("keeps the line attached as the whole section moves past the viewport", () => {
  const scroll = (box: typeof surface) => ({ ...box, top: box.top - 414 });
  expect(closingPathGeometry(scroll(surface), scroll(button), scroll(twin))).toEqual(
    closingPathGeometry(surface, button, twin),
  );
});
