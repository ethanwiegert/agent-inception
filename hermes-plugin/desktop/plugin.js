import { jsx, jsxs } from "react/jsx-runtime";
import { PANES_AREA, SandboxedFrame } from "@hermes/plugin-sdk";

const DEFAULT_WORLD_URL = "http://localhost:5173";
const URL_KEY = "worldUrl";

function ViewerPane({ url }) {
  return jsxs("div", {
    className: "flex h-full w-full flex-col bg-transparent",
    children: [
      jsx("div", {
        className:
          "flex items-center gap-2 border-b border-(--ui-border) px-3 py-2 text-sm text-(--ui-text-secondary)",
        children: `agent-inception — ${url}`,
      }),
      jsx("div", {
        className: "min-h-0 flex-1",
        children: jsx(SandboxedFrame, { src: url, title: "agent-inception island" }),
      }),
    ],
  });
}

export default {
  id: "agent-inception",
  name: "agent-inception",
  description: "Embed the agent-inception island viewer alongside the chat.",
  defaultEnabled: true,
  register(ctx) {
    const worldUrl = () => ctx.storage.get(URL_KEY, DEFAULT_WORLD_URL);

    ctx.register({
      id: "viewer",
      area: PANES_AREA,
      title: "agent-inception island",
      data: { placement: "right", width: "520px" },
      render: () => jsx(ViewerPane, { url: worldUrl() }),
    });

    ctx.registerSettingsPage?.({
      id: "viewer",
      title: "Viewer",
      icon: "project",
      order: 0,
      render: () => jsx(WorldUrlSettings, { storage: ctx.storage }),
    });
  },
};

function WorldUrlSettings({ storage }) {
  const initial = storage.get(URL_KEY, DEFAULT_WORLD_URL);
  return jsxs("form", {
    className: "flex flex-col gap-3 p-4 max-w-3xl",
    onSubmit: (event) => {
      event.preventDefault();
      const value = event.currentTarget.elements[URL_KEY].value.trim() || DEFAULT_WORLD_URL;
      storage.set(URL_KEY, value);
    },
    children: [
      jsx("label", {
        htmlFor: URL_KEY,
        className: "text-sm text-(--ui-text-secondary)",
        children: "World viewer URL",
      }),
      jsx("input", {
        id: URL_KEY,
        name: URL_KEY,
        type: "url",
        defaultValue: initial,
        className:
          "w-full rounded-md border border-(--ui-border) bg-(--ui-input) px-3 py-2 text-sm",
      }),
      jsx("button", {
        type: "submit",
        className: "self-start rounded-md bg-(--ui-accent) px-3 py-2 text-sm text-(--ui-on-accent)",
        children: "Save",
      }),
    ],
  });
}
