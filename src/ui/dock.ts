import { t } from "../i18n.ts";
import { svgIcon, WEATHER_PRESET_CLOUDS, type WeatherPreset } from "./dom.ts";

const MOOD_TIMES: readonly number[] = [0.36, 0.5, 0.73, 0.85];
const QUICK_WEATHER: readonly WeatherPreset[] = ["natural", "clear", "rain", "storm"];

export interface QuickDockHandlers {
  share?: () => void;
  time: (timeOfDay: number) => void;
  weather: (preset: WeatherPreset) => void;
  villageLife: (on: boolean) => void;
}

export function createQuickDock(on: QuickDockHandlers) {
  const dock = document.createElement("div");
  dock.className = "ai-dock";
  let curTimeIdx = 0;
  let curWeatherIdx = 0;
  let curLife = true;

  const shareBtn = document.createElement("button");
  shareBtn.type = "button";
  shareBtn.setAttribute("aria-expanded", "false");
  shareBtn.append(svgIcon([
    "M4 8.5A2.5 2.5 0 0 1 6.5 6h2.1l1.2-2h4.4l1.2 2h2.1A2.5 2.5 0 0 1 20 8.5v8.5a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17V8.5Z",
    "M12 16a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4Z",
  ]));
  shareBtn.onclick = () => on.share?.();
  if (!on.share) shareBtn.hidden = true;

  const timeBtn = document.createElement("button");
  timeBtn.type = "button";
  timeBtn.append(svgIcon(["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z", "M12 7v5l3.5 2"]));
  timeBtn.onclick = () => {
    curTimeIdx = (curTimeIdx + 1) % MOOD_TIMES.length;
    on.time(MOOD_TIMES[curTimeIdx]);
  };

  const weatherBtn = document.createElement("button");
  weatherBtn.type = "button";
  weatherBtn.append(svgIcon([
    "M7 18h10a4 4 0 0 0 .8-7.9A6 6 0 0 0 6.2 8.6 4.5 4.5 0 0 0 7 18Z",
    "M9 21l1-2M13 21l1-2M17 21l1-2",
  ]));
  weatherBtn.onclick = () => {
    curWeatherIdx = (curWeatherIdx + 1) % QUICK_WEATHER.length;
    on.weather(QUICK_WEATHER[curWeatherIdx]);
  };

  const heartBtn = document.createElement("button");
  heartBtn.type = "button";
  heartBtn.append(svgIcon([
    "M12 20s-7.5-4.7-7.5-10.2A4.3 4.3 0 0 1 12 6.8a4.3 4.3 0 0 1 7.5 3C19.5 15.3 12 20 12 20Z",
  ]));
  heartBtn.onclick = () => on.villageLife(!curLife);

  dock.append(shareBtn, timeBtn, weatherBtn, heartBtn);
  document.body.append(dock);

  const setTip = (button: HTMLButtonElement, text: string) => {
    button.title = text;
    button.setAttribute("aria-label", text);
  };

  return {
    applyLocale() {
      setTip(shareBtn, t("share.open"));
      setTip(timeBtn, t("panel.dockTime"));
      setTip(weatherBtn, t("panel.weather"));
      setTip(heartBtn, t("panel.dockLife"));
    },
    setShareOpen(isOpen: boolean) {
      shareBtn.classList.toggle("on", isOpen);
      shareBtn.setAttribute("aria-expanded", String(isOpen));
    },
    sync(heldClouds: number | null, life: boolean | null) {
      weatherBtn.classList.toggle("on", heldClouds !== null);
      const matched = QUICK_WEATHER.findIndex((preset) => {
        const clouds = WEATHER_PRESET_CLOUDS[preset];
        return clouds === heldClouds ||
          (clouds !== null && heldClouds !== null && Math.abs(clouds - heldClouds) < 0.001);
      });
      if (matched >= 0) curWeatherIdx = matched;
      if (life !== null) {
        curLife = life;
        heartBtn.classList.toggle("on", life);
      }
    },
  };
}
