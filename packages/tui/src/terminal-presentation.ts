import * as presentation from "../presentation/terminal-screen.ts";
import type { UpdatePresentation } from "./terminal.types.ts";

export { presentation };

export function subscribe(update: UpdatePresentation) {
  if (!import.meta.hot) return;

  import.meta.hot.accept("../presentation/terminal-screen.ts", (next) => {
    if (next)
      update({ createRenderer: next["createRenderer"], terminalColors: next["terminalColors"] });
  });
}
