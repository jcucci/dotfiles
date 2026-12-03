// tmux-style prefix (C-a). keys.json opens this popup; the next key picks an action.
// Mirrors ~/.config/tmux/tmux.conf. Resize and agent-cycle keys repeat, like `bind -r`.
import { View, div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { run, props, closeOverlay, theme, spaces, panes, agents, terminals, focused, exec, hc, home, shared, setShared, notify, nextCommand, layout } from "herdr";

const REPEAT_MS = 700;
const HOLD = "hold"; // terminal label: parked agents, skipped by C-a y
const SHIFTED = { "[": "{", "]": "}", "9": "(", "0": ")", "/": "?", "-": "_", "=": "+" };
const say = (title, level = "info", body) => notify({ title, body, level, timeout: 4000 });
const inside = (path, dir) => path === dir || path.startsWith(`${dir}/`);

// One spelling per key: "H", "}", "ctrl-a", "tab", "left"
function symbol(e) {
  const m = e.modifiers ?? {};
  if (m.control || e.keystroke?.startsWith("ctrl-")) return `ctrl-${e.key}`;
  if (e.key_char?.length === 1 && e.key_char > " ") return e.key_char;
  if (m.shift && e.key.length === 1) return SHIFTED[e.key] ?? e.key.toUpperCase();
  return e.key;
}

const space = () => spaces().find((s) => s.active);
const tab = () => space()?.tabs.find((t) => t.active);
const held = (address) => terminals().find((t) => t.address === address)?.labels?.[HOLD] === "1";

function goSpace(name, folder, argv) {
  const s = spaces().find((x) => x.name === name && !x.machine);
  if (s) return run("space.select", { id: s.id });
  run("space.new", { name, folder, machine: "", ...(argv ? { argv } : {}) });
}

// Jump to a named tab in this space, or back to the one we came from
function toggleApp(name, argv) {
  const s = space(), now = tab();
  if (!s || !now) return;
  const back = shared("prefix.back") ?? {};
  if (now.name === name) {
    const id = s.tabs.find((t) => t.id === back[s.id])?.id ?? s.tabs.find((t) => t.id !== now.id)?.id;
    return id && run("tab.select", { id });
  }
  setShared("prefix.back", { ...back, [s.id]: now.id });
  const there = s.tabs.find((t) => t.name === name);
  if (there) run("tab.select", { id: there.id });
  else run("tab.new", { name, argv });
}

function togglePane(direction) {
  const mine = panes().filter((p) => p.tab === tab()?.id);
  const at = mine.find((p) => p.focused) ?? mine[0], last = mine.at(-1);
  if (mine.length < 2) return run("pane.split", { direction });
  if (at.pane === last.pane) return run("pane.zoom", { pane: mine.at(-2).pane });
  if (mine.some((p) => p.zoomed)) run("pane.zoom", { pane: at.pane });
  run("pane.focus", { pane: last.pane });
}

function cycleAgent(step) {
  const list = agents().filter((a) => a.space === space()?.id);
  if (!list.length) return say("No agents in this space");
  const i = list.findIndex((a) => a.focused);
  run("agent.focus", { terminal: list[(i < 0 ? (step > 0 ? 0 : list.length - 1) : i + step + list.length) % list.length].address });
}

// Blocked before done, longest-waiting first; held agents are skipped
function nextWaiting() {
  const rank = { blocked: 0, done: 1 };
  const list = agents().filter((a) => a.status in rank && !held(a.address)).sort((a, b) => rank[a.status] - rank[b.status] || a.seq - b.seq);
  if (!list.length || (list.length === 1 && list[0].focused)) return say("No other agents waiting");
  run("agent.focus", { terminal: list[(list.findIndex((a) => a.focused) + 1) % list.length].address });
}

function toggleHold() {
  const mine = agents().filter((a) => a.tab === tab()?.id);
  const a = mine.find((x) => x.focused) ?? mine[0];
  if (!a) return say("No agent in this tab");
  const on = !held(a.address);
  hc(["label", a.address, `${HOLD}=${on ? "1" : ""}`]).then((r) =>
    r.code === 0 ? say(on ? "Agent on hold" : "Agent released") : say("Hold failed", "error", r.stderr));
}

// Same as the tab bar's Files / Changes buttons
function togglePanel(view) {
  const find = (n, id) => (n?.id === id ? n : (n?.children ?? []).reduce((hit, c) => hit ?? find(c, id), undefined));
  const panel = find(layout(), "panel"), body = find(panel, "panel-body");
  if (!body) return say("This layout has no Files or Changes panel");
  if (!panel.hidden && body.active === view) {
    setShared("changes.ignore_focus_until", Date.now() + 250);
    run("layout.hide", { id: "panel" });
    const f = focused();
    if (f?.pane) run("pane.focus", { pane: f.pane });
    else if (f?.terminal) run("pane.focus", { terminal: f.terminal });
    return;
  }
  run("layout.select", { stack: "panel-body", child: view });
  run("layout.show", { id: "panel" });
  if (view === "changes") {
    setShared("changes.ignore_focus_until", 0);
    setShared("changes.focus_at", Date.now());
  }
}

const EXTRA_PATH = "$HOME/.local/bin:$HOME/.cargo/bin:/opt/homebrew/bin:/usr/local/bin:/home/linuxbrew/.linuxbrew/bin";

async function gitOn(on, cwd, ...args) {
  const r = await exec("git", ["-C", cwd, ...args], on ? { on } : undefined);
  return r.code === 0 ? r.stdout.trim() : null;
}

async function repoAt(cwd, on = null) {
  const top = cwd && await gitOn(on, cwd, "rev-parse", "--show-toplevel");
  const common = top && await gitOn(on, cwd, "rev-parse", "--path-format=absolute", "--git-common-dir");
  if (!common) return null;
  const main = common.replace(/\/\.git$/, "");
  return { top, main, linked: top !== main, branch: await gitOn(on, top, "branch", "--show-current") };
}

// herdr-app prints what it made, so the new space's ids are known
async function make(...args) {
  const r = await exec("herdr-app", ["do", ...args]);
  const out = r.stdout.trim() ? JSON.parse(r.stdout) : {};
  if (r.code !== 0 || out.error) throw new Error(out.error || r.stderr || "herdr-app failed");
  return out;
}

// Same rule as claude() in zsh/claude.zsh
const account = (path, homeDir = home()) => (inside(path, `${homeDir}/projects/sharp`) ? "work" : "personal");

async function wtPathOn(on = null) {
  const r = await exec("sh", ["-c", `PATH="${EXTRA_PATH}:$PATH"; command -v wt`], on ? { on, timeout: 10_000 } : { timeout: 10_000 });
  return r.code === 0 ? r.stdout.trim() || "wt" : null;
}

async function homeOn(on = null) {
  if (!on) return home();
  const r = await exec("sh", ["-c", 'printf %s "$HOME"'], { on, timeout: 10_000 });
  if (r.code !== 0 || !r.stdout.trim()) throw new Error(`Could not resolve $HOME on ${on}.`);
  return r.stdout.trim();
}

const PROBE_WT = `PATH="${EXTRA_PATH}:$PATH"
wt_bin=$(command -v wt 2>/dev/null || true)
top=$([ -n "$1" ] && git -C "$1" rev-parse --show-toplevel 2>/dev/null || true)
common=$([ -n "$top" ] && git -C "$1" rev-parse --path-format=absolute --git-common-dir 2>/dev/null || true)
printf '%s\\n%s\\n%s\\n%s\\n' "$HOME" "$wt_bin" "$top" "$common"`;

async function probeWorktree(cwd, on = null) {
  try {
    const r = await exec("sh", ["-c", PROBE_WT, "_", cwd ?? ""], on ? { on, timeout: 10_000 } : { timeout: 10_000 });
    if (r.code !== 0) return null;
    const [userHome, wtBin, top, common] = r.stdout.split("\n");
    const main = common ? common.replace(/\/\.git$/, "") : null;
    return {
      home: userHome || (on ? null : home()),
      wtBin: wtBin || null,
      repo: top && main ? { top, main, linked: top !== main } : null,
    };
  } catch {
    return null;
  }
}

const sanitizeBranch = (branch) => branch.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");

async function newWorktree(cwd, branch, machine = null, preflight = null, spaceId = null) {
  const on = machine || null;
  const opts = on ? { on, timeout: 600_000 } : { timeout: 600_000 };
  const repo = preflight?.repo ?? await repoAt(cwd, on);
  if (!repo) throw new Error("Not in a git repository.");
  const targetHome = preflight?.home ?? await homeOn(on);
  const wtBin = preflight ? preflight.wtBin : await wtPathOn(on);
  const exists = await gitOn(on, repo.main, "show-ref", "--verify", `refs/heads/${branch}`) !== null;
  let path;
  if (wtBin) {
    const r = await exec(wtBin, ["-C", repo.main, "switch", "--no-cd", "--format", "json", ...(exists ? [] : ["--create"]), branch], opts);
    if (r.code !== 0) throw new Error(/needs approval/.test(r.stderr) ? "Project hooks need approval: run `wt config approvals add` in the repo, then retry." : r.stderr.slice(0, 400));
    path = JSON.parse(r.stdout).path;
    if (!path) throw new Error("wt reported no path.");
  } else {
    const repoName = repo.main.split("/").pop();
    const parentDir = repo.main.slice(0, -(repoName.length + 1));
    path = `${parentDir}/${repoName}-worktrees/${sanitizeBranch(branch)}`;
    const addArgs = exists ? ["worktree", "add", path, branch] : ["worktree", "add", "-b", branch, path, "HEAD"];
    const r = await exec("git", ["-C", repo.main, ...addArgs], opts);
    if (r.code !== 0) throw new Error(r.stderr.slice(0, 400) || "git worktree add failed.");
    const copyHook = `${targetHome}/.config/worktrunk/copy-local-files`;
    await exec("sh", ["-c", `[ -x "$1" ] && (cd "$2" && "$1" "$3") || true`, "_", copyHook, path, repo.main], opts);
  }
  if (account(path, targetHome) !== account(repo.main, targetHome)) {
    throw new Error(`${path} would use a different Claude account than ${repo.main}.`);
  }
  const open = panes().find((p) => p.cwd && inside(p.cwd, path)
    && (spaces().find((s) => s.tabs.some((t) => t.id === p.tab))?.machine ?? null) === on);
  if (open) return run("pane.focus", { pane: open.pane });
  const targetSpace = spaceId ?? space()?.id;
  if (!targetSpace) throw new Error("No active space.");
  await make("tab.new", JSON.stringify({ space: targetSpace, folder: path, name: branch }));
}

async function worktreeToClose(tabId = null) {
  const allSpaces = spaces();
  const targetTab = tabId
    ? allSpaces.flatMap((s) => s.tabs).find((t) => t.id === tabId)
    : tab();
  if (!targetTab) return null;
  const s = allSpaces.find((x) => x.tabs.some((t) => t.id === targetTab.id));
  if (!s) return null;
  const on = s.machine || null;
  const allPanes = panes();
  const mine = allPanes.filter((p) => p.tab === targetTab.id);
  const cwd = (mine.find((p) => p.focused && p.cwd) ?? mine.find((p) => p.cwd))?.cwd;
  const repo = await repoAt(cwd, on);
  if (!repo?.linked) return null;
  const sameMachineTabs = new Set(allSpaces.filter((x) => (x.machine || null) === on).flatMap((x) => x.tabs.map((t) => t.id)));
  const others = allPanes.filter((p) => p.tab !== targetTab.id && sameMachineTabs.has(p.tab) && p.cwd && inside(p.cwd, repo.top)).length;
  const w = {
    ...repo,
    on,
    tabId: targetTab.id,
    terminals: mine.map((p) => p.terminal).filter(Boolean),
    strays: mine.filter((p) => p.cwd && !inside(p.cwd, repo.top)).length,
    others,
    statuses: mine.map((p) => p.status).filter(Boolean),
  };
  w.why = await blocker(w);
  return w;
}

// Why a worktree can't be removed, or null. Dirty ones are refused.
async function blocker(w) {
  if (!w.branch) return "detached HEAD: remove it by hand";
  if (w.strays) return "this tab also has panes outside the worktree; close those first";
  if (w.others) return "another tab is still inside this worktree; close it first";
  const dirty = await gitOn(w.on, w.top, "status", "--porcelain");
  return dirty === null ? "git status failed" : dirty ? "uncommitted changes; commit or discard first" : null;
}

// wt keeps unmerged branches, so commits are never lost here.
async function removeWorktree(w) {
  const why = await blocker(w);
  if (why) throw new Error(`${w.branch ?? w.top}: ${why}.`);
  run("tab.close", { id: w.tabId, confirmed: true });
  const alive = () => terminals().some((t) => t.state === "live" && w.terminals.includes(t.address));
  for (let i = 0; i < 100 && alive(); i++) await exec("sleep", ["0.1"]);
  if (alive()) throw new Error(`${w.branch}: its terminals haven't stopped, so the worktree was kept.`);
  const opts = w.on ? { on: w.on, timeout: 600_000 } : { timeout: 600_000 };
  const wtBin = await wtPathOn(w.on);
  const r = wtBin
    ? await exec(wtBin, ["-C", w.main, "remove", w.branch, "--foreground", "--yes"], opts)
    : await exec("git", ["-C", w.main, "worktree", "remove", w.top], opts);
  if (r.code !== 0) throw new Error(`${w.branch}: ${r.stderr.slice(-400) || "worktree remove failed."}`);
  say(`Worktree ${w.branch} removed`, "success");
}

// Linked worktrees on disk for a repo checkout (excluding the main checkout, bare, and prunable).
async function linkedWorktrees(cwd, on = null) {
  const opts = on ? { on, timeout: 10_000 } : { timeout: 10_000 };
  const repo = await repoAt(cwd, on);
  if (!repo || repo.linked) return [];
  const r = await exec("git", ["-C", repo.main, "worktree", "list", "--porcelain"], opts);
  if (r.code !== 0) return [];
  const out = [];
  for (const block of r.stdout.split(/\n\n+/)) {
    const lines = block.split("\n");
    const path = lines.find((l) => l.startsWith("worktree "))?.slice(9);
    if (!path || path === repo.main || path === cwd) continue;
    if (lines.some((l) => l === "bare" || l.startsWith("prunable"))) continue;
    const branch = lines.find((l) => l.startsWith("branch "))?.slice(7).replace(/^refs\/heads\//, "") ?? null;
    out.push({ path, branch });
  }
  return out;
}

async function openSpaceWithWorktrees(d) {
  const on = d.machine ?? null;
  const created = await make("space.new", JSON.stringify({ folder: d.path, machine: on ?? "" }));
  const spaceId = created?.space;
  if (!spaceId) return;
  const worktrees = await linkedWorktrees(d.path, on).catch(() => []);
  if (!worktrees.length) return;
  const allPanes = panes();
  const sameMachineTabs = new Set(spaces().filter((s) => (s.machine ?? null) === on).flatMap((s) => s.tabs.map((t) => t.id)));
  let restored = 0;
  for (const wt of worktrees) {
    if (allPanes.some((p) => sameMachineTabs.has(p.tab) && p.cwd && inside(p.cwd, wt.path))) continue;
    try {
      await make("tab.new", JSON.stringify({ space: spaceId, folder: wt.path, ...(wt.branch ? { name: wt.branch } : {}) }));
      restored++;
    } catch {}
  }
  if (restored > 0 && created.tab) run("tab.select", { id: created.tab });
}

// Plain sh, run on each machine: projects (minus worktrunk folders), then zoxide.
// PATH is widened because a remote non-login shell may not have zoxide on it.
const LIST_DIRS = `PATH="${EXTRA_PATH}:$PATH"
printf '%s\\n' "$HOME"
for d in "$HOME"/projects/*/ "$HOME"/projects/sharp/*/; do
  d=\${d%/}
  case "$d" in *-worktrees) continue;; esac
  if [ -d "$d" ]; then printf '%s\\n' "$d"; fi
done
zoxide query -l 2>/dev/null | head -60
exit 0`;

async function dirsOn(machine) {
  const r = await exec("sh", ["-c", LIST_DIRS], { on: machine, timeout: 10_000 });
  if (r.code !== 0) throw new Error(r.stderr || "listing failed");
  const [root, ...rest] = r.stdout.split("\n").filter(Boolean);
  return [...new Set([...rest, root])].map((path) => ({
    machine, path, name: path.split("/").at(-1),
    short: path === root ? "~" : inside(path, root) ? `~${path.slice(root.length)}` : path,
  }));
}

// This computer (null) plus connected machines, the current space's machine first
async function machineNames() {
  let names = [];
  try {
    const r = await hc(["machine", "ls", "--json"]);
    names = (JSON.parse(r.stdout).machines ?? []).filter((m) => m.state === "connected" && !m.temporary).map((m) => m.name);
  } catch {}
  const here = space()?.machine ?? null;
  return [null, ...names].sort((a, b) => (b === here) - (a === here));
}

// Each space with the folder its first terminal is in. Read once per list:
// panes() and spaces() cover every machine, so calling them per folder is too slow.
function spaceFolders() {
  const all = panes();
  return spaces().map((s) => {
    const tabs = new Set(s.tabs.map((t) => t.id));
    return { s, cwd: all.find((p) => p.cwd && tabs.has(p.tab))?.cwd };
  }).filter((f) => f.cwd);
}

function spaceAt(d, folders = spaceFolders()) {
  return folders.find(({ s, cwd }) => (s.machine ?? null) === d.machine
    && (cwd === d.path || (s.name === d.name && inside(cwd, d.path))))?.s;
}

// One row per open tab, the shown one last so Enter goes somewhere else.
// `text` is what a search sees: every pane's folder and branch, plus names.
function openTabs() {
  const all = panes();
  const rows = spaces().flatMap((s) => s.tabs.map((t) => {
    const mine = all.filter((p) => p.tab === t.id);
    const cwd = (mine.find((p) => p.focused) ?? mine.find((p) => p.cwd))?.cwd ?? s.folder ?? "";
    const tidy = (path) => path.replace(/^\/(home|Users)\/[^/]+/, "~");
    return {
      tab: t.id, machine: s.machine ?? null, path: cwd, name: s.name, status: t.status,
      label: s.tabs.length > 1 || t.named ? `${s.name} · ${t.name}` : s.name,
      short: tidy(cwd), branch: mine.find((p) => p.branch)?.branch ?? "",
      text: [s.name, t.name, ...mine.flatMap((p) => [tidy(p.cwd ?? ""), p.branch ?? "", p.title ?? ""])].join(" "),
      here: s.active && t.active,
    };
  }));
  return [...rows.filter((r) => !r.here), ...rows.filter((r) => r.here)];
}

// Every typed word must appear; matches on the folder's own name come first
function matchDirs(dirs, query) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const hit = (text) => words.every((w) => text.toLowerCase().includes(w));
  const all = dirs.filter((d) => hit(`${d.text ?? ""} ${d.short} ${d.machine ?? "local"}`));
  if (!words.length) return all;
  const rank = (d) => (d.tab ? 0 : 2) + (hit(d.name) ? 0 : 1);
  return all.map((d, i) => [rank(d), i, d]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((x) => x[2]);
}

const go = (name, args) => () => run(name, args ?? {});
const KEYS = {
  "\\": ["split right", go("pane.split", { direction: "right" })],
  "-": ["split down", go("pane.split", { direction: "down" })],
  x: ["close pane", go("pane.close")],
  m: ["zoom", go("pane.zoom")],
  b: ["bottom pane", () => togglePane("down")],
  r: ["right pane", () => togglePane("right")],
  t: ["new tab", go("tab.new")],
  "[": ["prev tab", go("tab.prev")],
  "]": ["next tab", go("tab.next")],
  n: ["new worktree tab", "branch"],
  w: ["close tab / worktree", "close"],
  o: ["go to space / dir", "spaces"],
  N: ["new space in…", "dirs"],
  d: ["main space", () => goSpace("main", home())],
  k: ["k8s space", () => goSpace("k8s", home(), ["kubectl", "proxy"])],
  R: ["rename space", go("space.rename")],
  "(": ["prev space", go("space.prev")],
  ")": ["next space", go("space.next")],
  tab: ["last space", () => { const id = shared("prefix.last"); if (id) run("space.select", { id }); }],
  X: ["close space", go("space.close")],
  a: ["claude tab", () => toggleApp("claude", ["claude"])],
  y: ["next waiting agent", nextWaiting],
  Y: ["agent 1-9", "agent"],
  A: ["agent picker", go("mod.open", { name: "picker" })],
  h: ["hold agent", toggleHold],
  "{": ["prev agent here", () => cycleAgent(-1), true],
  "}": ["next agent here", () => cycleAgent(1), true],
  S: ["sidebar", go("layout.toggle", { id: "sidebar" })],
  f: ["files panel", () => togglePanel("files")],
  g: ["changes panel", () => togglePanel("changes")],
  "?": ["all shortcuts", go("app.help")],
  "ctrl-a": ["send C-a", "literal"],
  "ctrl-l": ["send C-l", "literal"],
};
for (const [key, direction] of [["H", "left"], ["J", "down"], ["K", "up"], ["L", "right"]]) {
  KEYS[key] = [`resize ${direction}`, go("pane.resize", { direction }), true];
  KEYS[direction] = [`go ${direction}`, () => {
    if (direction !== "right") setShared("changes.ignore_focus_until", Date.now() + 250);
    run("pane.go", { direction });
  }];
}

export default class Prefix extends View {
  init(_props, cx) {
    this.mode = "keys";
    this.error = "";
    this.gen = 0;
    this.cwd = focused()?.cwd ?? null;
    this.terminal = focused()?.terminal ?? null;
    this.handle = cx.focus_handle();
    this.handle.focus();
    // keys.json sends C-a here while the popup is open ("mod:prefix")
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (c === "literal" && this.mode === "keys") this.literal("ctrl+a");
        else if (c === "dirs" || c === "spaces") this.askDir(cx, c === "spaces");
      }
    });
    // Remember the previous space for C-a Tab
    const id = space()?.id;
    if (id && shared("prefix.current") !== id) {
      setShared("prefix.last", shared("prefix.current") ?? null);
      setShared("prefix.current", id);
    }
    if (props()?.action === "closeTab") this.askClose(cx, props()?.tabId ?? null);
  }

  close() { this.closed = true; closeOverlay(props().overlay); }

  fail(error, cx) { this.mode = "error"; this.error = String(error?.message ?? error); this.handle.focus(); cx.notify(); }

  work(cx, label, task) {
    this.mode = "busy"; this.error = label; cx.notify();
    cx.spawn(async (cx) => { try { await task(); this.close(); } catch (e) { this.fail(e, cx); } });
  }

  key(e, cx) {
    if (this.mode === "dirs") return this.dirKey(e, cx);
    if (this.mode === "branch" && e.key !== "escape") return; // the input has it
    cx.stop_propagation();
    if (e.key === "escape") return this.close();
    if (this.mode === "busy") return;
    if (this.mode === "error") return this.close();
    const k = symbol(e);
    if (this.mode === "agent") { this.close(); return /^[1-9]$/.test(k) && run("agent.select", { index: Number(k) }); }
    if (this.mode === "remove") {
      if (k === "y" && !this.target.why) return this.work(cx, "Removing worktree…", () => removeWorktree(this.target));
      if (k === "n") { this.close(); return run("tab.close", { id: this.target.tabId, confirmed: true }); }
      return k === "y" ? undefined : this.close();
    }

    const action = KEYS[k];
    if (!action) return this.close();
    const [, what, repeat] = action;
    if (what === "agent") { this.mode = "agent"; return cx.notify(); }
    if (what === "branch") return this.askBranch(cx);
    if (what === "close") return this.askClose(cx);
    if (what === "literal") return this.literal(k.replace("-", "+"));
    if (what === "dirs") return this.askDir(cx);
    if (what === "spaces") return this.askDir(cx, true);
    if (!repeat) { this.close(); return what(); }
    what();
    const gen = ++this.gen;
    this.handle.focus();
    cx.timer.after(REPEAT_MS, () => { if (gen === this.gen && this.mode === "keys") this.close(); });
  }

  literal(key) { this.close(); if (this.terminal) hc(["keys", this.terminal, key]); }

  // open: list open tabs above the folders (C-a o); without it, folders only (C-a N)
  askDir(cx, open = false) {
    this.open = open; this.only = false;
    this.mode = "dirs"; this.dirs = []; this.at = 0; this.query = ""; this.loading = true; this.notes = [];
    this.input = InputState.new({ placeholder: open ? "space, folder, branch or machine" : "project, folder or machine" });
    this.input.on("change", (_e, cx) => { this.query = this.input.value(); this.at = 0; cx.notify(); });
    this.input.on("submit", (_e, cx) => this.pickDir(cx));
    this.input.focus();
    cx.timer.after(100, () => this.input.focus());
    cx.spawn(async (cx) => {
      const names = await machineNames();
      const found = await Promise.all(names.map(async (m) => {
        try { return await dirsOn(m); } catch { this.notes.push(`${m ?? "this computer"}: no folders`); return []; }
      }));
      this.dirs = found.flat(); this.loading = false; cx.notify();
    });
    cx.notify();
  }

  rows() {
    if (!this.open) return matchDirs(this.dirs, this.query);
    const tabs = openTabs();
    const folders = this.only ? [] : spaceFolders();
    const dirs = this.only ? [] : this.dirs.filter((d) => !spaceAt(d, folders));
    return matchDirs([...tabs, ...dirs], this.query);
  }

  chooseDir(d, cx) {
    if (!d) return;
    if (d.tab) { this.close(); return run("tab.select", { id: d.tab }); }
    const there = spaceAt(d);
    if (there) { this.close(); return run("space.select", { id: there.id }); }
    this.work(cx, `Opening ${d.name}…`, () => openSpaceWithWorktrees(d));
  }

  pickDir(cx) {
    this.chooseDir(this.rows()[this.at], cx);
  }

  dirKey(e, cx) {
    const n = this.rows().length, k = symbol(e);
    if (k === "escape") { cx.stop_propagation(); return this.close(); }
    if (this.open && (k === "ctrl-s" || k === "ctrl-d")) {
      cx.stop_propagation();
      this.only = k === "ctrl-s"; this.at = 0;
      return cx.notify();
    }
    const step = k === "down" || k === "ctrl-n" ? 1 : k === "up" || k === "ctrl-p" ? -1 : 0;
    if (!step || !n) return; // the input has it
    cx.stop_propagation();
    this.at = (this.at + step + n) % n;
    cx.notify();
  }

  renderDirs(t) {
    const rows = this.rows(), size = 10;
    const from = Math.max(0, Math.min(this.at - 4, rows.length - size));
    const note = this.loading ? "Loading…" : [`${rows.length} ${this.open ? "matches" : "folders"}`, ...(this.open ? [this.only ? "ctrl-d: show all" : "ctrl-s: open only"] : []), ...this.notes].join(" · ");
    return v_flex().gap(6)
      .child(Input.new(this.input).h(34).px(10).rounded(8).border_1().border_color(t.accent).bg(t.background).text_color(t.foreground))
      .children(rows.slice(from, from + size).map((d, i) =>
        h_flex().id(`d-${from + i}`).h(22).px(8).gap(8).items_center().rounded(5).cursor_pointer()
          .bg(from + i === this.at ? t.selected : t.popover)
          .on_click((_e, cx) => this.chooseDir(d, cx))
          .when(Boolean(d.tab), (el) => el
            .child(div().w(8).flex_none().text_color(t[d.status] ?? t.accent).child("●"))
            .child(div().max_w(260).flex_none().truncate().text_color(t.foreground).child(d.label))
            .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child([d.short, d.branch].filter(Boolean).join("  "))))
          .when(!d.tab, (el) => el
            .child(div().flex_1().min_w(0).truncate().text_color(this.open ? t.muted : t.foreground).child(d.short)))
          .child(div().flex_none().text_color(t.dim).child(d.machine ?? "this computer"))))
      .child(div().text_size(11).text_color(t.dim).child(note));
  }

  openBranchPrompt(cx, cwd, machine, preflight, spaceId) {
    this.mode = "branch";
    this.input = InputState.new({ placeholder: "branch name" });
    this.input.on("submit", (_e, cx) => {
      const branch = this.input.value().trim();
      if (branch) this.work(cx, `Creating ${branch}…`, () => newWorktree(cwd, branch, machine, preflight, spaceId));
    });
    this.input.focus();
    cx.timer.after(100, () => this.input.focus());
    cx.notify();
  }

  askBranch(cx) {
    const s = space();
    const spaceId = s?.id ?? null;
    const machine = s?.machine ?? null;
    const tabs = new Set((s?.tabs ?? []).map((t) => t.id));
    const cwd = this.cwd || panes().find((p) => p.cwd && tabs.has(p.tab))?.cwd || s?.folder || null;
    this.mode = "busy";
    this.error = machine ? `Checking ${machine}…` : "Checking repo…";
    cx.notify();
    cx.spawn(async (cx) => {
      const preflight = await probeWorktree(cwd, machine);
      if (this.closed) return;
      if (!preflight?.repo) {
        this.fail("Not in a git repository.", cx);
        return;
      }
      this.openBranchPrompt(cx, cwd, machine, preflight, spaceId);
    });
  }

  askClose(cx, tabId = null) {
    const targetId = tabId ?? tab()?.id ?? null;
    this.mode = "busy"; this.error = "…"; cx.notify();
    cx.spawn(async (cx) => {
      try {
        this.target = await worktreeToClose(targetId);
        if (!this.target) { this.close(); run("tab.close", targetId ? { id: targetId } : {}); return; }
        this.mode = "remove";
        this.handle.focus();
        cx.notify();
      } catch (e) { this.fail(e, cx); }
    });
  }

  renderRemove(t, text) {
    const w = this.target;
    const blocked = Boolean(w.why);
    return v_flex().gap(8)
      .child(text("Close tab: also remove its worktree?"))
      .child(h_flex().gap(8)
        .child(text(w.branch ?? "(detached)", t.accent))
        .child(text(w.why ?? "clean", w.why ? t.blocked : t.muted))
        .when(w.statuses.some((x) => x === "working" || x === "blocked"), (el) => el.child(text("agent still busy", t.working))))
      .child(text(blocked ? "y  unavailable until the above is resolved" : "y  remove worktree and close tab", blocked ? t.dim : t.foreground))
      .child(text("n  close tab, keep worktree on disk"))
      .child(text("Esc  cancel", t.dim));
  }

  render() {
    const t = theme();
    const text = (s, c = t.foreground) => div().text_color(c).child(s);
    const body = v_flex().id("prefix").track_focus(this.handle).on_key_down((e, cx) => this.key(e, cx))
      .size_full().p(14).gap(8).bg(t.popover).text_size(12.5)
      .child(div().font_semibold().text_color(t.accent).child("C-a"));
    if (this.mode === "dirs") return body.child(this.renderDirs(t));
    if (this.mode === "branch") return body.child(text("New worktree branch"))
      .child(Input.new(this.input).h(34).px(10).rounded(8).border_1().border_color(t.accent).bg(t.background).text_color(t.foreground));
    if (this.mode === "agent") return body.child(text("Agent number: 1-9"));
    if (this.mode === "busy") return body.child(text(this.error, t.muted));
    if (this.mode === "error") return body.child(text(this.error, t.blocked)).child(text("Any key closes", t.dim));
    if (this.mode === "remove") return body.child(this.renderRemove(t, text));
    return body.child(h_flex().flex_wrap().children(Object.entries(KEYS).map(([k, [label]]) =>
      h_flex().w(190).h(22).gap(8).child(div().w(52).text_color(t.accent).child(k)).child(text(label, t.muted)))));
  }
}
