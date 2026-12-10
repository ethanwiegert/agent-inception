export type WeatherPreset = "natural" | "clear" | "breezy" | "cloudy" | "rain" | "storm";

export const WEATHER_PRESET_CLOUDS: Record<WeatherPreset, number | null> = {
  natural: null,
  clear: 0.05,
  breezy: 0.28,
  cloudy: 0.68,
  rain: 0.86,
  storm: 0.97,
};

export function injectStyles(css: string): HTMLStyleElement {
  const style = document.createElement("style");
  style.textContent = css;
  document.head.append(style);
  return style;
}

export function svgIcon(paths: readonly string[]): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  for (const d of paths) {
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
}

export function downloadBlob(blob: Blob, filename: string, revokeDelayMs = 10_000): void {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), revokeDelayMs);
}
