import { Buffer } from "node:buffer";
import { reportActivity, RESTORE_TITLE, SAVE_TITLE, setTitle } from "./terminal-sequences.ts";

type Status = "idle" | "stopped" | "working" | "blocked" | "done" | "error";

const permissionMessage = Buffer.from("Approve a shell command").toString("base64");

export function createProgramStatus() {
  let current: Status | undefined;
  let titleReset: NodeJS.Timeout | undefined;

  function start() {
    return SAVE_TITLE + report("idle");
  }

  function report(state: Status) {
    if (state === current) return "";

    clearTimeout(titleReset);
    const title = state === "working" || state === "stopped" ? state : "kundi";
    const activity = state === "stopped" ? "idle" : state;

    current = state;
    const permission = state === "blocked" ? `:kind=permission:msg=${permissionMessage}` : "";

    return setTitle(title) + reportActivity(activity, permission);
  }

  function interrupted(write: (output: string) => void) {
    write(report("stopped"));
    titleReset = setTimeout(() => write(report("idle")), 1000);
  }

  function acknowledge() {
    return current === "done" || current === "error" ? report("idle") : "";
  }

  function stop() {
    return report("idle") + setTitle("") + RESTORE_TITLE;
  }

  return { start, report, interrupted, acknowledge, stop };
}
