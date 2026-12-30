import { View, div } from "gpui-kit";
import {
  checking,
  closeOverlay,
  exec,
  focused,
  hc,
  notify,
  panes,
  props as getProps,
  run,
  spaces,
} from "herdr";

async function readPromptState(cwd, on) {
  const opts = on ? { cwd, on, timeout: 5000 } : { cwd, timeout: 5000 };
  try {
    const res = await exec("diffvet", ["prompt", "--format", "json"], opts);
    if (res.code === 0 && res.stdout.trim()) {
      const parsed = JSON.parse(res.stdout);
      return {
        revision: typeof parsed.revision === "number" ? parsed.revision : 0,
        verdict: typeof parsed.verdict === "string" ? parsed.verdict : null,
        markdown: typeof parsed.markdown === "string" ? parsed.markdown : null,
      };
    }
  } catch {
    // Fall back below for older diffvet binaries or missing saved prompt.
  }

  try {
    const res = await exec("diffvet", ["prompt"], opts);
    if (res.code === 0 && res.stdout) {
      return { revision: 0, verdict: null, markdown: res.stdout };
    }
  } catch {
    // No saved prompt yet.
  }

  return null;
}

function parseJsonSafe(text) {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function findPaneForTerminal(terminalAddr, on) {
  const all = panes();
  const candidates = new Set([terminalAddr]);
  if (on && !terminalAddr.includes("/")) {
    candidates.add(`${on}/${terminalAddr}`);
  }
  return all.find((p) => p.terminal && candidates.has(p.terminal)) ?? null;
}

function normalizeRemoteAddr(addr, on) {
  if (on && addr && !addr.includes("/")) {
    return `${on}/${addr}`;
  }
  return addr;
}

async function waitForReviewExit(waitAddr) {
  let exitCode = null;
  for (;;) {
    const waited = await hc(["wait", "--json", "--timeout", "180", waitAddr]);
    const got = await hc(["get", "--json", waitAddr]);
    if (got.code === 3) {
      return exitCode;
    }
    const info = parseJsonSafe(got.stdout);
    if (info && typeof info.exit_code === "number") {
      exitCode = info.exit_code;
    }
    if (
      waited.code === 11 ||
      waited.code === 3 ||
      info?.state === "finished" ||
      info?.status === "finished" ||
      info?.exit_code != null
    ) {
      return exitCode;
    }
  }
}

export default class DiffvetReview extends View {
  init(initProps, cx) {
    this.overlayId =
      initProps?.overlay ?? getProps()?.overlay ?? "diffvet-review";
    if (checking()) return;

    const f = focused();
    const space =
      spaces().find((s) => s.id === f?.space) ?? spaces().find((s) => s.active);
    const originPane =
      panes().find((p) => p.pane === f?.pane) ??
      panes().find((p) => p.tab === f?.tab && p.cwd) ??
      null;
    const originTabId =
      f?.tab ??
      originPane?.tab ??
      space?.tabs.find((t) => t.active)?.id ??
      null;
    const originTerminal = f?.terminal ?? originPane?.terminal ?? null;
    const isAgent = Boolean(originPane?.program?.agent);
    const cwd = f?.cwd ?? originPane?.cwd ?? space?.folder ?? null;
    const on = space?.machine ?? null;

    if (!space || !cwd) {
      notify({
        title: "diffvet review",
        body: "No active workspace folder found.",
        level: "warning",
        timeout: 4000,
      });
      if (this.overlayId) closeOverlay(this.overlayId);
      return;
    }

    cx.spawn(async (cx) => {
      try {
        const before = await readPromptState(cwd, on);
        const localSpaceId = space.id.includes("/")
          ? space.id.split("/").slice(1).join("/")
          : space.id;

        const runArgs = [
          "run",
          "--bg",
          "--json",
          "--rm",
          "--no-parent",
          "--no-notify",
          "--cwd",
          cwd,
          ...(on ? ["--on", on] : []),
          "--label",
          `herdr.space=${localSpaceId}`,
          "--",
          "diffvet",
          "review",
        ];

        const started = await hc(runArgs);
        if (started.code !== 0) {
          const errObj = parseJsonSafe(started.stderr);
          const detail =
            errObj?.error?.message ||
            started.stderr.trim() ||
            `hc run exited with code ${started.code}`;
          notify({
            title: "diffvet review failed",
            body: detail,
            level: "error",
            timeout: 6000,
          });
          return;
        }

        const startedJson = parseJsonSafe(started.stdout);
        const rawAddr =
          startedJson?.address ??
          startedJson?.terminal ??
          startedJson?.id ??
          null;
        if (!rawAddr) {
          notify({
            title: "diffvet review failed",
            body: "Could not determine launched terminal address.",
            level: "error",
            timeout: 5000,
          });
          return;
        }

        const waitAddr = normalizeRemoteAddr(rawAddr, on);

        // Wait briefly for Herdr to adopt the labeled terminal into a tab, then focus it.
        let reviewPane = null;
        for (let i = 0; i < 60; i++) {
          reviewPane = findPaneForTerminal(waitAddr, on);
          if (reviewPane) break;
          await cx.sleep(50);
        }

        if (reviewPane) {
          run("space.select", { id: space.id });
          run("tab.rename", { id: reviewPane.tab, name: "diffvet review" });
          run("tab.select", { id: reviewPane.tab });
          run("pane.focus", { pane: reviewPane.pane });
        }

        const exitCode = await waitForReviewExit(waitAddr);

        // Ensure the finished review pane is closed when diffvet exited cleanly.
        if (exitCode === 0 || exitCode === null) {
          const lingering = findPaneForTerminal(waitAddr, on);
          if (lingering) {
            run("pane.close", { pane: lingering.pane });
          }
        }

        // Return focus straight back to the originating agent/terminal tab.
        run("space.select", { id: space.id });
        if (originTabId) run("tab.select", { id: originTabId });
        if (originTerminal) run("pane.focus", { terminal: originTerminal });

        const after = await readPromptState(cwd, on);
        const isNewVerdict = Boolean(
          after &&
            ((after.revision > 0 && after.revision > (before?.revision ?? 0)) ||
              (after.revision === 0 &&
                after.markdown &&
                after.markdown !== (before?.markdown ?? null))),
        );

        if (!isNewVerdict) {
          if (exitCode !== null && exitCode !== 0) {
            notify({
              title: "diffvet review exited with error",
              body: `Process exited with status ${exitCode}`,
              level: "warning",
              timeout: 5000,
            });
          }
          return;
        }

        if (after.markdown) {
          cx.write_to_clipboard(after.markdown);
        }

        const verdictLabel = after.verdict ?? "VERDICT";
        if (originTerminal && isAgent) {
          const promptMsg =
            verdictLabel === "APPROVE"
              ? "diffvet review submitted (APPROVE). Run `diffvet prompt --format json` and follow the approval instructions."
              : "diffvet review submitted (REQUEST_CHANGES). Run `diffvet prompt --format json` and address all review feedback.";
          await hc(["send", originTerminal, promptMsg]);
          notify({
            title: `diffvet: ${verdictLabel}`,
            body: "Sent to agent and copied to clipboard.",
            level: "success",
            timeout: 4000,
          });
        } else {
          notify({
            title: `diffvet: ${verdictLabel}`,
            body: "Compiled prompt copied to clipboard.",
            level: "info",
            timeout: 4000,
          });
        }
      } finally {
        const oid = this.overlayId ?? "diffvet-review";
        closeOverlay(oid);
        run("overlay.close", { id: oid });
      }
    });
  }

  render() {
    return div();
  }
}
