// Novo's complete character stays within the original motion envelope.
export type NovoDetail = "main" | "mini" | "icon";
export interface NovoPoint { x: number; y: number }
export interface NovoOval extends NovoPoint { rx: number; ry: number }
export interface NovoGeometry {
  shell: readonly NovoPoint[]; face: NovoOval;
  antennae: readonly [readonly NovoPoint[], readonly NovoPoint[]];
  feet: readonly NovoOval[]; emblem: NovoOval | null; amber: NovoOval | null;
  bounds: { left: number; right: number; top: number; bottom: number };
}
export const NOVO_PALETTE = Object.freeze({
  shell: "#14372e", leaf: "#82e4af", bud: "#48b68c", face: "#fff3df", eye: "#17181c", emblem: "#34d399", amber: "#f5a524",
});
export function novoBodyPoint(angle: number, rx: number, ry: number): NovoPoint {
  const c = Math.cos(angle), s = Math.sin(angle), e = 2 / 2.55;
  return { x: rx * (.93 + .06 * s) * Math.sign(c) * Math.abs(c) ** e,
    y: ry * (.105 + .74 * Math.sign(s) * Math.abs(s) ** e) };
}
export function getNovoGeometry(rx: number, ry: number, detail: NovoDetail): NovoGeometry | null {
  if (![rx, ry].every(v => Number.isFinite(v) && v >= .5)) return null;
  const oval = (x: number, y: number, w: number, h: number): NovoOval => ({ x: x * rx, y: y * ry, rx: w * rx, ry: h * ry });
  // Two folded leaves echo the plant forms on the Novo Twin. Sample the
  // outline once per shape so the app icons and canvas use identical paths.
  const antenna = (side: number): NovoPoint[] => {
    const length = side < 0 ? .45 : .60;
    const height = side < 0 ? .35 : .51;
    return Array.from({length: 25}, (_, i) => {
      const a = i * Math.PI / 12;
      const u = (1 - Math.cos(a)) / 2;
      const fold = Math.sin(a) * (.10 + .09 * u);
      return { x: side * rx * (.01 + length * u + fold * .68),
        y: ry * (-.44 - height * u + fold * .8) };
    });
  };
  const small = detail === "mini";
  return {
    shell: Array.from({ length: 73 }, (_, i) => novoBodyPoint(i / 72 * Math.PI * 2, rx, ry)),
    face: oval(0, .10, .78, .48), antennae: [antenna(-1), antenna(1)],
    feet: small ? [] : [oval(-.34, .81, .16, .105), oval(.34, .81, .16, .105)],
    emblem: small ? null : oval(0, .68, .102, .11),
    amber: small || rx < 8 ? null : oval(.215, .65, .03, .036),
    bounds: { left: -.96 * rx, right: .96 * rx, top: -ry, bottom: .98 * ry },
  };
}
