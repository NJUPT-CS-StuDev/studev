/** Neutralize a light in linear sRGB without changing its photopic luminance. */
export function neutralLightLevel(r: number, g: number, b: number) {
  return .2126*r + .7152*g + .0722*b;
}
