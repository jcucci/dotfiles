// Pure helpers for jcucci.work-unread: bounded parsing, app/window matching,
// markup neutralization for tooltips/notifications, and nudge scheduling.
.pragma library

var MAX_FILE_CHARS = 2 * 1024 * 1024
var MAX_ENTRIES = 200
var MAX_SUMMARY_CHARS = 72
var MAX_BODY_CHARS = 90
var MAX_TOOLTIP_ITEMS = 5

// Neutralize untrusted strings before passing them to any Omarchy-owned tooltip
// or notification sink whose internal Text format we do not control. Replacing
// ASCII angle brackets guarantees Qt's AutoText / mightBeRichText never parses
// HTML/markup tags such as <img src="...">.
function neutralizeText(value, maxLen) {
  var limit = typeof maxLen === "number" && maxLen > 0 ? maxLen : MAX_BODY_CHARS
  var text = String(value === undefined || value === null ? "" : value)
  text = text
    .replace(/[\r\n\t]+/g, " ")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/</g, "\u2039")
    .replace(/>/g, "\u203a")
    .replace(/\s+/g, " ")
    .trim()
  if (text.length > limit) {
    text = text.slice(0, Math.max(1, limit - 1)).trim() + "\u2026"
  }
  return text
}

function classifyNotification(entry) {
  if (!entry || typeof entry !== "object") return ""
  var groupKey = String(entry.groupKey || "").toLowerCase().trim()
  var source = String(entry.source || "").toLowerCase().trim()
  var app = String(entry.app || "").toLowerCase().trim()

  if (groupKey === "app:slack"
      || source === "slack"
      || app === "slack"
      || source === "slack.com"
      || /\.slack\.com$/.test(source)
      || /^web:(?:[a-z0-9-]+\.)?slack\.com$/.test(groupKey)) {
    return "slack"
  }

  if (/^web:(?:[a-z0-9-]+\.)*outlook\.[a-z0-9.-]+$/.test(groupKey)
      || /(?:^|\.)outlook\.(?:office|office365|cloud\.microsoft|live)(?:\.[a-z0-9.-]+)?$/.test(source)
      || app === "outlook"
      || app.indexOf("outlook") !== -1) {
    return "outlook"
  }

  return ""
}

function classifyWindow(wmClass, title) {
  var cls = String(wmClass || "").toLowerCase().trim()
  var winTitle = String(title || "").toLowerCase().trim()

  if (cls === "slack"
      || /^slack[.-]/.test(cls)
      || cls.indexOf("chrome-app.slack.com") === 0
      || cls.indexOf("chrome-slack.com") === 0) {
    return "slack"
  }

  if (cls === "outlook"
      || cls.indexOf("outlook.") !== -1
      || (cls.indexOf("chrome-") === 0 && cls.indexOf("outlook") !== -1)) {
    return "outlook"
  }

  // Fallback for a Chromium/Brave tab explicitly showing Outlook if not in PWA class
  if (/^(chromium|google-chrome|brave-browser|microsoft-edge)/.test(cls)
      && /\boutlook\b/.test(winTitle)) {
    return "outlook"
  }

  return ""
}

function isMissedReason(reason) {
  var value = String(reason || "").toLowerCase()
  return value === "expired" || value === "silenced"
}

function parseHistory(text) {
  var raw = String(text || "")
  if (!raw.trim() || raw.length > MAX_FILE_CHARS) return []
  var parsed
  try {
    parsed = JSON.parse(raw)
  } catch (e) {
    return []
  }
  if (!Array.isArray(parsed)) return []

  var out = []
  var count = Math.min(parsed.length, MAX_ENTRIES)
  for (var i = 0; i < count; i++) {
    var item = parsed[i]
    if (!item || typeof item !== "object" || Array.isArray(item)) continue
    var ts = Number(item.ts)
    var closedTs = Number(item.closed_ts)
    if (!isFinite(ts) || ts <= 0) continue
    out.push({
      key: String(item.key || "").slice(0, 120),
      app: String(item.app || "").slice(0, 120),
      source: String(item.source || "").slice(0, 120),
      groupKey: String(item.groupKey || "").slice(0, 160),
      summary: String(item.summary || "").slice(0, 256),
      body: String(item.body || "").slice(0, 512),
      ts: ts,
      closedTs: isFinite(closedTs) ? closedTs : ts,
      closedReason: String(item.closed_reason || "").slice(0, 32)
    })
  }
  return out
}

function parseQuiet(text) {
  var raw = String(text || "")
  if (!raw.trim() || raw.length > 65536) return false
  try {
    var parsed = JSON.parse(raw)
    return !!(parsed && typeof parsed === "object" && parsed.dnd === true)
  } catch (e) {
    return false
  }
}

function parseState(text) {
  var raw = String(text || "")
  if (!raw.trim() || raw.length > 65536) return null
  try {
    var parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null
    var seen = parsed.lastSeenTs && typeof parsed.lastSeenTs === "object" ? parsed.lastSeenTs : {}
    var outlookTs = Number(seen.outlook)
    var slackTs = Number(seen.slack)
    var snoozeUntil = Number(parsed.snoozeUntilTs)
    if (!isFinite(outlookTs) || !isFinite(slackTs)) return null
    return {
      lastSeenTs: {
        outlook: Math.max(0, outlookTs),
        slack: Math.max(0, slackTs)
      },
      snoozeUntilTs: isFinite(snoozeUntil) && snoozeUntil > 0 ? snoozeUntil : 0
    }
  } catch (e) {
    return null
  }
}

function serialiseState(state) {
  var seen = (state && state.lastSeenTs) || {}
  return JSON.stringify({
    lastSeenTs: {
      outlook: Number(seen.outlook) || 0,
      slack: Number(seen.slack) || 0
    },
    snoozeUntilTs: Number(state && state.snoozeUntilTs) || 0
  }) + "\n"
}

function emptyBucket() {
  return { count: 0, oldestTs: 0, newestTs: 0, items: [] }
}

function computeUnread(historyEntries, lastSeenTs) {
  var seenMap = lastSeenTs || { outlook: 0, slack: 0 }
  var buckets = {
    outlook: emptyBucket(),
    slack: emptyBucket()
  }
  var dedupe = Object.create(null)

  for (var i = 0; i < historyEntries.length; i++) {
    var entry = historyEntries[i]
    var kind = classifyNotification(entry)
    if (!kind) continue
    if (!isMissedReason(entry.closedReason)) continue

    var cutoff = Number(seenMap[kind]) || 0
    if (entry.ts <= cutoff) continue

    var dedupeKey = entry.key || (kind + ":" + entry.ts + ":" + entry.summary)
    if (dedupe[dedupeKey]) continue
    dedupe[dedupeKey] = true

    var bucket = buckets[kind]
    bucket.count += 1
    if (bucket.oldestTs === 0 || entry.ts < bucket.oldestTs) bucket.oldestTs = entry.ts
    if (entry.ts > bucket.newestTs) bucket.newestTs = entry.ts

    bucket.items.push({
      key: dedupeKey,
      ts: entry.ts,
      summary: neutralizeText(entry.summary, MAX_SUMMARY_CHARS),
      body: neutralizeText(entry.body, MAX_BODY_CHARS)
    })
  }

  buckets.outlook.items.sort(function(a, b) { return b.ts - a.ts })
  buckets.slack.items.sort(function(a, b) { return b.ts - a.ts })

  return buckets
}

function formatPreviewLine(item) {
  if (!item) return ""
  var summary = neutralizeText(item.summary, MAX_SUMMARY_CHARS)
  var body = neutralizeText(item.body, MAX_BODY_CHARS)
  if (summary && body && body.indexOf(summary) !== 0) {
    return summary + " \u2014 " + body
  }
  return summary || body || "New notification"
}

function formatTooltip(appLabel, bucket) {
  var label = neutralizeText(appLabel, 32)
  if (!bucket || bucket.count <= 0) return label + " \u2014 no unread notifications"

  var lines = [label + " \u2014 " + bucket.count + " unread"]
  var shown = Math.min(bucket.items.length, MAX_TOOLTIP_ITEMS)
  for (var i = 0; i < shown; i++) {
    lines.push("\u2022 " + formatPreviewLine(bucket.items[i]))
  }
  if (bucket.count > shown) {
    lines.push("+" + (bucket.count - shown) + " more")
  }
  lines.push("Click to open \u00b7 Right-click to mark read")
  return lines.join("\n")
}

function shouldNudge(unread, nowSec, opts) {
  if (!opts || opts.enabled !== true) return false
  if (opts.dnd === true) return false
  if (!unread) return false

  var total = (unread.outlook ? unread.outlook.count : 0) + (unread.slack ? unread.slack.count : 0)
  if (total <= 0) return false

  var intervalSec = Math.max(60, Number(opts.intervalSec) || 900)
  var snoozeUntil = Number(opts.snoozeUntilTs) || 0
  if (nowSec < snoozeUntil) return false

  var oldest = 0
  if (unread.outlook && unread.outlook.count > 0 && unread.outlook.oldestTs > 0) {
    oldest = unread.outlook.oldestTs
  }
  if (unread.slack && unread.slack.count > 0 && unread.slack.oldestTs > 0) {
    oldest = oldest === 0 ? unread.slack.oldestTs : Math.min(oldest, unread.slack.oldestTs)
  }
  if (oldest <= 0) return false
  if (nowSec - oldest < intervalSec) return false

  var lastNudge = Number(opts.lastNudgeTs) || 0
  if (lastNudge > 0 && nowSec - lastNudge < intervalSec) return false

  return true
}

function buildNudgePayload(unread, intervalMinutes) {
  var outlookCount = unread && unread.outlook ? unread.outlook.count : 0
  var slackCount = unread && unread.slack ? unread.slack.count : 0
  var snoozeMin = Math.max(5, Math.min(120, Math.round(Number(intervalMinutes) || 15)))

  var headline = ""
  var description = ""
  var actions = []

  if (outlookCount > 0 && slackCount > 0) {
    headline = "Unread work messages"
    var parts = ["Outlook: " + outlookCount, "Slack: " + slackCount]
    var latestOutlook = unread.outlook.items[0]
    var latestSlack = unread.slack.items[0]
    var latest = (!latestSlack || (latestOutlook && latestOutlook.ts >= latestSlack.ts)) ? latestOutlook : latestSlack
    var preview = latest ? formatPreviewLine(latest) : ""
    description = parts.join(" \u00b7 ") + (preview ? "\n" + preview : "")
    actions = [
      { label: "Open Outlook", argv: ["omarchy-shell", "jcucci.work-unread", "focus", "outlook"] },
      { label: "Open Slack", argv: ["omarchy-shell", "jcucci.work-unread", "focus", "slack"] },
      { label: "Mark read", argv: ["omarchy-shell", "jcucci.work-unread", "markRead", "all"] }
    ]
  } else if (outlookCount > 0) {
    headline = outlookCount === 1 ? "1 unread Outlook email" : (outlookCount + " unread Outlook emails")
    description = formatPreviewLine(unread.outlook.items[0])
    actions = [
      { label: "Open Outlook", argv: ["omarchy-shell", "jcucci.work-unread", "focus", "outlook"] },
      { label: "Snooze " + snoozeMin + "m", argv: ["omarchy-shell", "jcucci.work-unread", "snooze", String(snoozeMin)] },
      { label: "Mark read", argv: ["omarchy-shell", "jcucci.work-unread", "markRead", "outlook"] }
    ]
  } else if (slackCount > 0) {
    headline = slackCount === 1 ? "1 unread Slack message" : (slackCount + " unread Slack messages")
    description = formatPreviewLine(unread.slack.items[0])
    actions = [
      { label: "Open Slack", argv: ["omarchy-shell", "jcucci.work-unread", "focus", "slack"] },
      { label: "Snooze " + snoozeMin + "m", argv: ["omarchy-shell", "jcucci.work-unread", "snooze", String(snoozeMin)] },
      { label: "Mark read", argv: ["omarchy-shell", "jcucci.work-unread", "markRead", "slack"] }
    ]
  }

  var safeHeadline = neutralizeText(headline, 80)
  var safeDescription = neutralizeText(description, 220)
  if (safeDescription.charAt(0) === "-") safeDescription = "\u00b7 " + safeDescription

  return {
    headline: safeHeadline,
    description: safeDescription,
    actions: actions
  }
}

function extractWidgetSettings(barConfig, widgetId) {
  var defaults = { nudgeEnabled: true, nudgeIntervalMinutes: 15 }
  if (!barConfig || typeof barConfig !== "object") return defaults
  var layout = barConfig.layout
  if (!layout || typeof layout !== "object") return defaults

  var sections = ["left", "centerBegin", "center", "centerEnd", "right", "tray"]
  for (var s = 0; s < sections.length; s++) {
    var list = layout[sections[s]]
    if (!Array.isArray(list)) continue
    for (var i = 0; i < list.length; i++) {
      var item = list[i]
      if (!item || typeof item !== "object" || item.id !== widgetId) continue
      var enabled = item.nudgeEnabled === undefined ? defaults.nudgeEnabled : !!item.nudgeEnabled
      var minutes = Number(item.nudgeIntervalMinutes)
      if (!isFinite(minutes) || minutes < 5 || minutes > 120) minutes = defaults.nudgeIntervalMinutes
      return {
        nudgeEnabled: enabled,
        nudgeIntervalMinutes: Math.round(minutes)
      }
    }
  }
  return defaults
}
