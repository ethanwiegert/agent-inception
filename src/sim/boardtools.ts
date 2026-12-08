import type { Handler } from "./jobs.ts";

export const BOARD_HANDLERS: Record<string, Handler> = {
  board(sim, agent, args) {
    const action = args.action ?? "list";
    const board = sim.board;
    if (action === "list") {
      if (args.id !== undefined || args.text !== undefined) {
        throw new Error("list takes no id or text; reply or done do.");
      }
      return board.text(agent);
    }
    if (action === "reply") return board.reply(agent, args.id, args.text);
    if (action === "done") return board.done(agent, args.id, args.text);
    throw new Error(`action is list, reply or done, not ${JSON.stringify(action)}.`);
  },
};
