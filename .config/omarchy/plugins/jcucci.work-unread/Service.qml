// Singleton service for jcucci.work-unread.
// Watches Omarchy's notification history + DND state and Hyprland window focus,
// exposes live Outlook/Slack unread counts to BarWidget.qml, and sends optional
// periodic --transient nudge toasts.
import QtQuick
import Quickshell
import Quickshell.Io
import Quickshell.Wayland
import Quickshell.Hyprland
import qs.Commons

import "Model.js" as Model

Item {
  id: service

  // Injected by omarchy-shell for service plugins.
  property var shell: null
  property var manifest: null

  readonly property string stateHome: Quickshell.env("XDG_STATE_HOME") || (Quickshell.env("HOME") + "/.local/state")
  readonly property string notifDir: stateHome + "/omarchy/notifications"
  readonly property string stateFilePath: stateHome + "/omarchy/work-unread.json"

  // Settings pulled live from shell.json via shell.barConfig.
  readonly property var widgetSettings: Model.extractWidgetSettings(shell ? shell.barConfig : null, "jcucci.work-unread")
  readonly property bool nudgeEnabled: widgetSettings.nudgeEnabled
  readonly property int nudgeIntervalMinutes: widgetSettings.nudgeIntervalMinutes

  // Public state bound by BarWidget.qml on each monitor.
  property int outlookCount: 0
  property int slackCount: 0
  property string outlookTooltip: ""
  property string slackTooltip: ""
  property bool doNotDisturb: false

  // Internal state.
  property var unreadState: ({ outlook: Model.emptyBucket(), slack: Model.emptyBucket() })
  property var historyEntries: []
  property var lastSeenTs: ({ outlook: 0, slack: 0 })
  property double snoozeUntilTs: 0
  property double lastNudgeTs: 0
  property int nudgeNotificationId: 0
  property bool stateReady: false
  property bool stateLoaded: false
  property bool historyLoaded: false
  property bool stateDirty: false
  property string previousFocusedApp: ""

  // Reactive Wayland active window tracking.
  readonly property var activeToplevel: ToplevelManager.activeToplevel
  readonly property string activeAppId: activeToplevel ? String(activeToplevel.appId || "") : ""
  readonly property string activeTitle: activeToplevel ? String(activeToplevel.title || "") : ""
  readonly property string focusedApp: Model.classifyWindow(activeAppId, activeTitle)

  function nowSec() {
    return Date.now() / 1000
  }

  onFocusedAppChanged: {
    var prev = previousFocusedApp
    var curr = focusedApp
    previousFocusedApp = curr
    var now = nowSec()
    var changed = false

    // Leaving Outlook or Slack: advance watermark so toasts that arrived while
    // we were looking at the window do not register as missed seconds later.
    if (prev === "outlook" || prev === "slack") {
      if (bumpLastSeen(prev, now)) changed = true
    }
    // Entering Outlook or Slack: clear unread immediately.
    if (curr === "outlook" || curr === "slack") {
      if (bumpLastSeen(curr, now)) changed = true
    }
    if (changed) {
      saveStateSoon()
      recompute()
    }
  }

  function bumpLastSeen(app, ts) {
    if (app !== "outlook" && app !== "slack") return false
    var next = {
      outlook: Number(lastSeenTs.outlook) || 0,
      slack: Number(lastSeenTs.slack) || 0
    }
    if (ts <= next[app]) return false
    next[app] = ts
    lastSeenTs = next
    return true
  }

  function markRead(target) {
    var which = String(target || "all").toLowerCase()
    var now = nowSec()
    var changed = false
    if (which === "all" || which === "outlook") {
      if (bumpLastSeen("outlook", now)) changed = true
    }
    if (which === "all" || which === "slack") {
      if (bumpLastSeen("slack", now)) changed = true
    }
    if (which === "all") snoozeUntilTs = 0
    if (changed) saveStateSoon()
    recompute()
    return "ok"
  }

  function snooze(minutes) {
    var mins = Math.max(1, Math.min(240, Number(minutes) || nudgeIntervalMinutes || 15))
    snoozeUntilTs = nowSec() + mins * 60
    lastNudgeTs = nowSec()
    saveStateSoon()
    return "ok"
  }

  function findWindowFor(app) {
    var list = Hyprland.toplevels ? Hyprland.toplevels.values : []
    var best = null
    var bestOrder = 999999
    for (var i = 0; i < list.length; i++) {
      var ipc = list[i].lastIpcObject
      if (!ipc) continue
      var wmClass = String(ipc["class"] || "")
      var title = String(ipc.title || "")
      if (Model.classifyWindow(wmClass, title) !== app) continue
      var order = ipc.focusHistoryID !== undefined ? Number(ipc.focusHistoryID) : 9999
      if (order < bestOrder) {
        bestOrder = order
        best = { address: String(ipc.address || "") }
      }
    }
    return best
  }

  function focusApp(target) {
    var app = String(target || "").toLowerCase()
    if (app !== "outlook" && app !== "slack") return "unknown"

    markRead(app)

    var win = findWindowFor(app)
    if (win && /^0x[0-9a-f]+$/i.test(win.address)) {
      Hyprland.dispatch('hl.dsp.focus({window = hl.get_window("address:' + win.address + '")})')
      return "ok"
    }

    // Fallback to Omarchy's window-focus helper if Hyprland cache is stale.
    if (app === "slack") {
      Util.execArgv(["omarchy-hyprland-focus-app", "^slack$"])
    } else if (app === "outlook") {
      Util.execArgv(["omarchy-hyprland-focus-app", "outlook\\."])
    }
    return "ok"
  }

  function recompute() {
    if (!stateLoaded || !historyLoaded) return

    // If user is actively looking at Outlook or Slack, keep its watermark live.
    if (focusedApp === "outlook" || focusedApp === "slack") {
      if (bumpLastSeen(focusedApp, nowSec())) saveStateSoon()
    }

    var unread = Model.computeUnread(historyEntries, lastSeenTs)
    unreadState = unread
    outlookCount = unread.outlook.count
    slackCount = unread.slack.count
    outlookTooltip = Model.formatTooltip("Outlook", unread.outlook)
    slackTooltip = Model.formatTooltip("Slack", unread.slack)

    if (outlookCount === 0 && slackCount === 0) {
      lastNudgeTs = 0
      nudgeNotificationId = 0
    }
  }

  function maybeNudge(force) {
    if (!stateLoaded || !historyLoaded) return false
    var now = nowSec()
    var ok = force === true
      ? (outlookCount + slackCount > 0)
      : Model.shouldNudge(unreadState, now, {
          enabled: nudgeEnabled,
          intervalSec: nudgeIntervalMinutes * 60,
          dnd: doNotDisturb,
          lastNudgeTs: lastNudgeTs,
          snoozeUntilTs: snoozeUntilTs
        })
    if (!ok) return false

    var payload = Model.buildNudgePayload(unreadState, nudgeIntervalMinutes)
    if (!payload.headline) return false

    var args = [
      "omarchy-notification-send",
      "--app-name", "work-unread",
      "--transient",
      "-g", "\u{f009a}",
      "-u", "normal",
      "-t", "15000",
      "-p"
    ]
    if (nudgeNotificationId > 0) {
      args.push("-r", String(nudgeNotificationId))
    }
    args.push(payload.headline)
    if (payload.description) args.push(payload.description)

    for (var i = 0; i < payload.actions.length; i++) {
      args.push("--action", payload.actions[i].label)
      for (var j = 0; j < payload.actions[i].argv.length; j++) {
        args.push(payload.actions[i].argv[j])
      }
    }

    lastNudgeTs = now
    nudgeProc.running = false
    nudgeProc.command = args
    nudgeProc.running = true
    return true
  }

  function saveStateSoon() {
    if (!stateLoaded) return
    stateDirty = true
    if (!saveTimer.running) saveTimer.start()
  }

  function flushState() {
    if (!stateDirty || !stateLoaded || !stateReady) return
    stateDirty = false
    stateFile.setText(Model.serialiseState({
      lastSeenTs: lastSeenTs,
      snoozeUntilTs: snoozeUntilTs
    }))
  }

  function handleStateLoaded(text) {
    if (stateLoaded) return
    var parsed = Model.parseState(text)
    if (parsed) {
      lastSeenTs = parsed.lastSeenTs
      snoozeUntilTs = parsed.snoozeUntilTs
    } else {
      // First run: start clean from now so historical entries from before
      // installation do not flood the bar.
      var now = nowSec()
      lastSeenTs = { outlook: now, slack: now }
      snoozeUntilTs = 0
      stateDirty = true
    }
    stateLoaded = true
    if (stateDirty) saveStateSoon()
    recompute()
  }

  function reloadNotificationFiles() {
    historyFile.reload()
    quietFile.reload()
  }

  // Ensure private state file exists before writing.
  Process {
    id: statePrepare
    command: ["bash", "-c",
      "umask 077\n" +
      "file=$1\n" +
      "mkdir -p -- \"$(dirname -- \"$file\")\" || exit 1\n" +
      "if [[ -L $file ]]; then rm -f -- \"$file\"; fi\n" +
      "if [[ -f $file ]]; then chmod 600 -- \"$file\"; else : >\"$file\"; fi\n",
      "work-unread-state", service.stateFilePath]
    onExited: function(code) { service.stateReady = (code === 0) }
  }

  Process {
    id: nudgeProc
    running: false
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: {
        var id = parseInt(String(text || "").trim(), 10)
        if (isFinite(id) && id > 0) service.nudgeNotificationId = id
      }
    }
  }

  FileView {
    id: stateFile
    path: service.stateReady ? service.stateFilePath : ""
    atomicWrites: true
    printErrors: false
    onLoaded: service.handleStateLoaded(text())
    onLoadFailed: service.handleStateLoaded("")
  }

  FileView {
    id: historyFile
    path: service.notifDir + "/history.json"
    watchChanges: true
    printErrors: false
    onFileChanged: reload()
    onLoaded: {
      service.historyEntries = Model.parseHistory(text())
      service.historyLoaded = true
      service.recompute()
    }
    onLoadFailed: {
      service.historyEntries = []
      service.historyLoaded = true
      service.recompute()
    }
  }

  FileView {
    id: quietFile
    path: service.notifDir + "/quiet.json"
    watchChanges: true
    printErrors: false
    onFileChanged: reload()
    onLoaded: service.doNotDisturb = Model.parseQuiet(text())
    onLoadFailed: service.doNotDisturb = false
  }

  // omarchy.notifications writes atomically (temp file + rename), which swaps
  // inodes. A light 5-second reload guarantees updates are never missed even if
  // inotify stops tracking a replaced inode.
  Timer {
    id: pollTimer
    interval: 5000
    repeat: true
    running: true
    onTriggered: service.reloadNotificationFiles()
  }

  // Evaluate periodic nudge eligibility every 30s.
  Timer {
    id: nudgeTimer
    interval: 30000
    repeat: true
    running: true
    onTriggered: service.maybeNudge(false)
  }

  Timer {
    id: saveTimer
    interval: 250
    onTriggered: service.flushState()
  }

  // Keep Hyprland toplevel cache fresh for instant cross-workspace focusing.
  Connections {
    target: Hyprland
    function onRawEvent(event) {
      if (event.name === "openwindow" || event.name === "closewindow" || event.name === "activewindowv2") {
        hyprRefreshTimer.restart()
      }
    }
  }

  Timer {
    id: hyprRefreshTimer
    interval: 150
    onTriggered: Hyprland.refreshToplevels()
  }

  Component.onCompleted: {
    previousFocusedApp = focusedApp
    statePrepare.running = true
    Hyprland.refreshToplevels()
  }

  Component.onDestruction: flushState()

  ShellIpc {
    target: "jcucci.work-unread"

    function status(): string {
      return JSON.stringify({
        outlookCount: service.outlookCount,
        slackCount: service.slackCount,
        doNotDisturb: service.doNotDisturb,
        focusedApp: service.focusedApp,
        nudgeEnabled: service.nudgeEnabled,
        nudgeIntervalMinutes: service.nudgeIntervalMinutes,
        lastSeenTs: service.lastSeenTs,
        snoozeUntilTs: service.snoozeUntilTs
      })
    }

    function focus(app: string): string {
      return service.focusApp(app)
    }

    function markRead(app: string): string {
      return service.markRead(app)
    }

    function snooze(minutes: string): string {
      return service.snooze(minutes)
    }

    function refresh(): string {
      service.reloadNotificationFiles()
      return "ok"
    }

    function nudgeNow(): string {
      return service.maybeNudge(true) ? "sent" : "none"
    }
  }
}
