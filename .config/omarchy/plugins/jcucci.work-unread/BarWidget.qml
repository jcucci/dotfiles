// Bar widget for jcucci.work-unread.
// Renders compact Outlook and Slack unread badges only when unacknowledged
// notifications exist. Left-click focuses the app window and clears the badge;
// right-click marks that app read without switching workspaces.
import QtQuick
import QtQuick.Layouts
import qs.Commons
import qs.Commons as Commons
import qs.Ui

BarWidget {
  id: root
  moduleName: "jcucci.work-unread"

  property var unreadService: null

  function resolveService() {
    if (unreadService) return
    if (bar && bar.shell && typeof bar.shell.serviceFor === "function") {
      var found = bar.shell.serviceFor("jcucci.work-unread")
      if (found) unreadService = found
    }
  }

  Component.onCompleted: resolveService()
  onBarChanged: resolveService()

  // Handles any startup/hot-reload ordering where Service.qml registers just
  // after BarWidget.qml mounts.
  Timer {
    interval: 500
    repeat: true
    running: root.unreadService === null
    onTriggered: root.resolveService()
  }

  readonly property int outlookCount: unreadService ? unreadService.outlookCount : 0
  readonly property int slackCount: unreadService ? unreadService.slackCount : 0
  readonly property string outlookTooltip: unreadService ? unreadService.outlookTooltip : ""
  readonly property string slackTooltip: unreadService ? unreadService.slackTooltip : ""
  readonly property bool hasAny: outlookCount > 0 || slackCount > 0

  visible: hasAny
  implicitWidth: hasAny ? (vertical ? barSize : contentFlow.implicitWidth) : 0
  implicitHeight: hasAny ? (vertical ? contentFlow.implicitHeight : barSize) : 0

  GridLayout {
    id: contentFlow
    anchors.centerIn: parent
    columns: root.vertical ? 1 : 2
    columnSpacing: Style.space(2)
    rowSpacing: Style.space(2)

    BarIconButton {
      id: outlookButton
      visible: root.outlookCount > 0
      bar: root.bar
      text: "\u{f01ee}"
      labelText: !root.vertical ? Commons.I18n.formatNumber(root.outlookCount) : ""
      slotSize: Style.bar.iconSlot * (!root.vertical ? (root.outlookCount >= 10 ? 1.85 : 1.55) : 1)
      active: true
      activeColor: root.bar ? root.bar.urgent : Commons.Color.urgent
      tooltipText: root.outlookTooltip
      onPressed: function(button) {
        if (!root.unreadService) return
        if (button === Qt.RightButton) root.unreadService.markRead("outlook")
        else if (button === Qt.LeftButton) root.unreadService.focusApp("outlook")
      }
    }

    BarIconButton {
      id: slackButton
      visible: root.slackCount > 0
      bar: root.bar
      text: "\u{f04b1}"
      labelText: !root.vertical ? Commons.I18n.formatNumber(root.slackCount) : ""
      slotSize: Style.bar.iconSlot * (!root.vertical ? (root.slackCount >= 10 ? 1.85 : 1.55) : 1)
      active: true
      activeColor: root.bar ? root.bar.urgent : Commons.Color.urgent
      tooltipText: root.slackTooltip
      onPressed: function(button) {
        if (!root.unreadService) return
        if (button === Qt.RightButton) root.unreadService.markRead("slack")
        else if (button === Qt.LeftButton) root.unreadService.focusApp("slack")
      }
    }
  }
}
