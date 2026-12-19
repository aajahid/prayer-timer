import QtQuick
import QtQuick.Layouts
import Quickshell
import Quickshell.Io
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "Model.js" as Model

// Prayer timer bar widget (aaj.prayer-timer): the next prayer and its
// countdown, set by hand to match the local mosque.
//
// Left click opens today's list, right click opens settings. Settings
// (times and toggles) live in this widget's shell.json entry, written back
// with updateEntryInline like the clock's. Which alerts already fired
// today lives separately in ~/.local/state/omarchy/prayer-timer/fired.json,
// so an alert does not reload every bar widget by rewriting shell.json.
//
// previewFrozen/previewNowMs exist for `omarchy agent look plugin --set`:
// with them the widget holds a fixed moment, and no alert can fire.
BarWidget {
  id: root
  moduleName: "aaj.prayer-timer"
  implicitWidth: root.vertical ? Style.bar.iconSlot : faceRow.implicitWidth + Style.space(14)
  implicitHeight: root.vertical ? Style.bar.iconSlot : barSize

  readonly property string glyph: "\u{F1827}"
  readonly property color fg: Commons.Color.popups.text
  readonly property color dimFg: Qt.darker(Commons.Color.popups.text, 1.5)

  property bool popupOpen: false
  property bool settingsOpen: false
  property bool previewFrozen: false
  property real previewNowMs: -1

  // Widget settings from shell.json, normalized with defaults.
  readonly property var cfg: Model.normalizeConfig(root.settings)

  property real nowMs: Date.now()
  property real effectiveNowMs: Date.now()
  property string nextPrayerId: "fajr"
  property int nextMinutes: Model.defaultMinutes("fajr")
  property bool nextIsTomorrow: false
  property real msUntilMs: 0
  property bool dueNow: false
  property bool warningNow: false
  property string countdownDisplay: ""
  property var todayEntries: []
  property string settingsError: ""

  // Fired alerts, persisted as date|prayer|kind keys.
  property var firedKeys: []
  property bool firedLoaded: false
  property bool stateReady: false
  property bool stateInitStarted: false
  readonly property string stateHome: Quickshell.env("XDG_STATE_HOME") || ((Quickshell.env("HOME") || "/tmp") + "/.local/state")
  readonly property string stateDir: stateHome + "/omarchy/prayer-timer"

  readonly property var timeRows: [
    { settingKey: "fajr", prayerId: "fajr", labelKey: "prayers.fajr", alertsKey: "fajrAlerts" },
    { settingKey: "sunrise", prayerId: "sunrise", labelKey: "prayers.sunrise", alertsKey: "" },
    { settingKey: "dhuhr", prayerId: "dhuhr", labelKey: "prayers.dhuhr", alertsKey: "dhuhrAlerts" },
    { settingKey: "fridayDhuhr", prayerId: "dhuhr", labelKey: "prayers.dhuhr", alertsKey: "" },
    { settingKey: "asr", prayerId: "asr", labelKey: "prayers.asr", alertsKey: "asrAlerts" },
    { settingKey: "maghrib", prayerId: "maghrib", labelKey: "prayers.maghrib", alertsKey: "maghribAlerts" },
    { settingKey: "isha", prayerId: "isha", labelKey: "prayers.isha", alertsKey: "ishaAlerts" }
  ]

  readonly property var globalToggles: [
    { settingKey: "showSunrise", labelKey: "showSunrise" },
    { settingKey: "fridayEnabled", labelKey: "fridayOverride" },
    { settingKey: "preEnabled", labelKey: "preAlarm" },
    { settingKey: "atEnabled", labelKey: "atAlarm" },
    { settingKey: "soundOn", labelKey: "sound" }
  ]

  Translations { id: strings; directory: Qt.resolvedUrl("i18n") }

  function close() {
    popupOpen = false
    settingsOpen = false
  }

  function effectiveNow() {
    return previewFrozen && previewNowMs > 0 ? previewNowMs : nowMs
  }

  // Computed fresh rather than read off the cfg binding: the settings
  // change handler runs while that binding is still evaluating during
  // creation, and reading it then gives undefined. Normalizing the small
  // settings object here is cheap and always current.
  function configNow() {
    return Model.normalizeConfig(root.settings)
  }

  // Recompute the displayed countdown from the current moment and times.
  // Called on every tick and whenever settings, preview overrides, or the
  // popup asks for a fresh read; translated text itself stays in bindings
  // so a language switch re-renders it.
  function recompute() {
    var config = configNow()
    effectiveNowMs = effectiveNow()
    var now = new Date(effectiveNowMs)
    var next = Model.nextPrayer(config, now)
    nextPrayerId = next.entry.id
    nextMinutes = next.entry.minutes
    nextIsTomorrow = next.tomorrow
    msUntilMs = next.msUntil
    dueNow = next.due
    warningNow = Model.inWarningWindow(config, next)
    countdownDisplay = next.due ? strings.t("now") : Model.formatCountdown(next.msUntil)
    todayEntries = Model.displayList(config, now, effectiveNowMs, next)
  }

  function barTooltip() {
    var name = strings.t("prayers." + root.nextPrayerId)
    if (root.dueNow) return strings.t("dueLine").arg(name)
    if (root.nextIsTomorrow)
      return strings.t("nextTomorrowTooltip").arg(name).arg(Model.formatMinutes(root.nextMinutes)).arg(Model.formatCountdown(root.msUntilMs))
    return strings.t("nextTooltip").arg(name).arg(Model.formatMinutes(root.nextMinutes)).arg(Model.formatCountdown(root.msUntilMs))
  }

  function tick() {
    if (!previewFrozen) nowMs = Date.now()
    recompute()
    checkAlerts()
    scheduleNext()
  }

  function scheduleNext() {
    if (previewFrozen) {
      tickTimer.stop()
      return
    }
    var delay = Model.nextTickDelay(effectiveNowMs, msUntilMs, dueNow)
    tickTimer.interval = Math.max(200, delay)
    tickTimer.restart()
  }

  // ---- settings -------------------------------------------------------

  // Written straight back to this widget's shell.json entry, like the
  // clock and elsewhen widgets do. Applied locally first so the bar
  // changes on the edit itself.
  function persistSettings(values) {
    var entry = { id: root.moduleName }
    for (var existing in root.settings) if (existing !== "id") entry[existing] = root.settings[existing]
    for (var key in values) entry[key] = values[key]

    root.settings = entry
    if (root.bar && root.bar.shell && typeof root.bar.shell.updateEntryInline === "function")
      root.bar.shell.updateEntryInline(root.moduleName, entry)
  }

  function persistToggle(settingKey, currentlyChecked) {
    var values = {}
    values[settingKey] = !currentlyChecked
    persistSettings(values)
  }

  function setPrayerAlerts(prayerId, currentlyChecked) {
    var values = {}
    values[prayerId + "Alerts"] = !currentlyChecked
    persistSettings(values)
  }

  function timeTextFor(settingKey) {
    return Model.formatMinutes(configNow()[settingKey])
  }

  function commitTime(settingKey, field) {
    var minutes = Model.parseTimeMinutes(field.text)
    if (minutes === null) {
      settingsError = strings.t("invalidTime")
      field.text = timeTextFor(settingKey)
      return
    }
    settingsError = ""
    var values = {}
    values[settingKey] = Model.formatMinutes(minutes)
    persistSettings(values)
    field.text = Model.formatMinutes(minutes)
  }

  function commitPreMinutes(field) {
    var minutes = Model.parseMinutesInput(field.text)
    if (minutes === null) {
      settingsError = strings.t("invalidMinutes")
      field.text = String(configNow().preMinutes)
      return
    }
    settingsError = ""
    persistSettings({ preMinutes: minutes })
    field.text = String(minutes)
  }

  // Fields are not bound to settings, because typing would break the
  // binding; instead they are refreshed from config whenever settings
  // change elsewhere, leaving any field being edited alone.
  function syncSettingsFields() {
    for (var i = 0; i < timeRepeater.count; i++) {
      var rowItem = timeRepeater.itemAt(i)
      if (rowItem && rowItem.field && !rowItem.field.activeFocus)
        rowItem.field.text = timeTextFor(rowItem.settingKey)
    }
    if (minutesField && !minutesField.activeFocus)
      minutesField.text = String(configNow().preMinutes)
  }

  // ---- alerts ---------------------------------------------------------

  // One widget instance per monitor would otherwise fire every alert once
  // per screen. The first live instance for this id is the only one that
  // alerts; the rest only display.
  function isPrimaryInstance() {
    if (!root.bar || typeof root.bar.moduleWidgets !== "function") return true
    var peers = root.bar.moduleWidgets(root.moduleName)
    if (!peers || peers.length === 0) return true
    return peers[0] === root
  }

  function fireAlert(event) {
    var config = configNow()
    var name = strings.t("prayers." + event.prayerId)
    var headline = ""
    var urgency = "normal"
    if (event.kind === "pre") {
      headline = strings.tn("alertPre", config.preMinutes).arg(name).arg(config.preMinutes)
      urgency = "normal"
    } else {
      headline = strings.t("alertAt").arg(name)
      urgency = "critical"
    }
    // Argv, never a shell string: the headline is data, not a command.
    Util.execArgv(["omarchy-notification-send", "--app-name", "aaj.prayer-timer",
      "-u", urgency, "-g", root.glyph, headline])
    if (config.soundOn)
      Util.execArgv(["paplay", "/usr/share/sounds/freedesktop/stereo/bell.oga"])
  }

  function checkAlerts() {
    // No alerts in a preview, off the real bar, before the fired list has
    // loaded from disk, or from a non-primary screen instance.
    if (previewFrozen || !root.bar || !firedLoaded || !isPrimaryInstance()) return

    var due = Model.dueAlerts(configNow(), new Date(effectiveNowMs), firedKeys)
    if (due.length === 0) return

    var next = firedKeys.slice()
    for (var i = 0; i < due.length; i++) {
      fireAlert(due[i])
      next.push(due[i].key)
    }
    firedKeys = Model.pruneFiredKeys(next, new Date(effectiveNowMs))
    saveFired()
  }

  function saveFired() {
    if (!stateReady || !firedLoaded) return
    firedKeys = Model.pruneFiredKeys(firedKeys, new Date(effectiveNowMs))
    firedFile.setText(JSON.stringify(firedKeys) + "\n")
  }

  // Merged rather than replaced, so two instances loading and writing the
  // same file cannot lose each other's keys.
  function loadFired(text) {
    var parsed = []
    try {
      var value = JSON.parse(text || "[]")
      if (value && typeof value === "object" && value.length !== undefined) parsed = value
    } catch (e) {
      parsed = []
    }
    var first = !firedLoaded
    firedKeys = Model.mergeFiredKeys(firedKeys, parsed, new Date(effectiveNow()))
    firedLoaded = true
    if (first) {
      recompute()
      checkAlerts()
    }
  }

  // The state directory and its file are created before the FileView opens
  // it, so the file exists (and can be 0600) from the first read. Started
  // from onBarChanged, so previews, which have no bar, never touch it.
  function ensureState() {
    if (stateInitStarted) return
    stateInitStarted = true
    statePrep.running = true
  }

  Process {
    id: statePrep
    command: ["bash", "-c",
      "dir=$1\n" +
      "umask 077\n" +
      "mkdir -p -- \"$dir\" && chmod 700 -- \"$dir\" || exit 1\n" +
      "file=$dir/fired.json\n" +
      "if [[ -L $file ]]; then rm -f -- \"$file\"; fi\n" +
      "if [[ -f $file ]]; then chmod 600 -- \"$file\"; elif [[ ! -e $file ]]; then : >\"$file\" && chmod 600 -- \"$file\"; fi\n",
      "aaj-prayer-timer-state", root.stateDir]
    onExited: function(code) { if (code === 0) root.stateReady = true }
  }

  FileView {
    id: firedFile
    path: root.stateReady ? root.stateDir + "/fired.json" : ""
    atomicWrites: true
    watchChanges: true
    printErrors: false
    onLoaded: root.loadFired(text())
    onLoadFailed: root.loadFired("")
  }

  Timer {
    id: tickTimer
    interval: 60000
    repeat: false
    onTriggered: root.tick()
  }

  onSettingsChanged: {
    recompute()
    syncSettingsFields()
    scheduleNext()
  }
  onPreviewFrozenChanged: {
    recompute()
    scheduleNext()
  }
  onPreviewNowMsChanged: if (previewFrozen) recompute()
  onPopupOpenChanged: if (popupOpen) recompute()
  onSettingsOpenChanged: if (settingsOpen) {
    recompute()
    syncSettingsFields()
  }
  onBarChanged: {
    ensureState()
    checkAlerts()
  }

  Component.onCompleted: {
    recompute()
    syncSettingsFields()
    if (root.bar) ensureState()
    scheduleNext()
  }

  // Bar face, laid out like the media widget: a glyph and a label side by
  // side in a centred row, so the label's line box centres in the bar the
  // same way its neighbours do. A single text run through WidgetButton
  // put this label a pixel low beside them.
  Row {
    id: faceRow
    anchors.centerIn: parent
    spacing: Style.space(6)

    OpticalGlyph {
      anchors.verticalCenter: parent.verticalCenter
      width: Style.bar.iconCanvas
      height: Style.bar.iconCanvas
      text: root.glyph
      fontFamily: root.bar ? root.bar.fontFamily : Style.font.family
      fontSize: Style.font.body
      paintedSize: Style.bar.iconSize
      property real activeBlend: root.dueNow || root.warningNow ? 1 : 0
      color: Util.mix(root.bar ? root.bar.barForeground : Commons.Color.foreground,
        root.bar ? root.bar.urgent : Commons.Color.urgent, activeBlend)
      Behavior on activeBlend {
        enabled: !root.bar || root.bar.foregroundAnimationEnabled
        NumberAnimation { duration: Style.duration(160) }
      }
    }

    Text {
      anchors.verticalCenter: parent.verticalCenter
      anchors.verticalCenterOffset: Style.space(1)
      visible: !root.vertical
      textFormat: Text.PlainText
      text: strings.t("prayers." + root.nextPrayerId) + " "
        + (root.dueNow ? strings.t("now") : root.countdownDisplay)
      property real activeBlend: root.dueNow || root.warningNow ? 1 : 0
      color: Util.mix(root.bar ? root.bar.barForeground : Commons.Color.foreground,
        root.bar ? root.bar.urgent : Commons.Color.urgent, activeBlend)
      font.family: root.bar ? root.bar.fontFamily : Style.font.family
      font.pixelSize: Style.font.body
      Behavior on activeBlend {
        enabled: !root.bar || root.bar.foregroundAnimationEnabled
        NumberAnimation { duration: Style.duration(160) }
      }
    }
  }

  MouseArea {
    anchors.fill: parent
    hoverEnabled: true
    cursorShape: Qt.PointingHandCursor
    acceptedButtons: Qt.LeftButton | Qt.RightButton | Qt.MiddleButton
    onClicked: function(mouse) {
      if (mouse.button === Qt.RightButton) {
        root.popupOpen = false
        root.settingsOpen = true
      } else if (mouse.button === Qt.MiddleButton) {
        // Middle click does nothing: left is today, right is settings.
      } else {
        root.settingsOpen = false
        root.popupOpen = !root.popupOpen
      }
    }
    onEntered: if (root.bar) root.bar.showTooltip(root, root.barTooltip())
    onExited: if (root.bar) root.bar.hideTooltip(root)
  }

  // ---- today popup ----------------------------------------------------

  PopupCard {
    id: popup
    anchorItem: root
    bar: root.bar
    owner: root
    open: root.popupOpen
    contentWidth: popup.fittedContentWidth(Style.space(300))
    contentHeight: popup.fittedContentHeight(column.implicitHeight)

    Column {
      id: column
      width: parent.width
      spacing: Style.space(8)

      RowLayout {
        width: parent.width
        spacing: Style.space(8)

        Text {
          Layout.fillWidth: true
          textFormat: Text.PlainText
          text: strings.t("title")
          color: root.fg
          font.family: Style.font.family
          font.pixelSize: Style.font.subtitle
          font.bold: true
        }

        Text {
          textFormat: Text.PlainText
          text: new Date(root.effectiveNowMs).toLocaleString(Qt.locale(Commons.I18n.formatLocale), "dddd d MMMM")
          color: root.dimFg
          font.family: Style.font.family
          font.pixelSize: Style.font.caption
        }
      }

      Text {
        width: parent.width
        textFormat: Text.PlainText
        text: root.dueNow
          ? strings.t("dueLine").arg(strings.t("prayers." + root.nextPrayerId))
          : root.nextIsTomorrow
            ? strings.t("nextTomorrowLine").arg(strings.t("prayers." + root.nextPrayerId)).arg(Model.formatCountdown(root.msUntilMs))
            : strings.t("nextLine").arg(strings.t("prayers." + root.nextPrayerId)).arg(Model.formatCountdown(root.msUntilMs))
        color: root.fg
        font.family: Style.font.family
        font.pixelSize: Style.font.body
        font.bold: true
      }

      Column {
        width: parent.width
        spacing: Style.space(4)

        Repeater {
          model: root.todayEntries

          RowLayout {
            required property var modelData
            width: parent.width
            spacing: Style.space(8)

            Text {
              Layout.fillWidth: true
              textFormat: Text.PlainText
              text: strings.t("prayers." + modelData.id)
                + (modelData.fridayOverride ? " · " + strings.t("fridayTag") : "")
              color: modelData.isNext ? Commons.Color.accent
                : modelData.isPast ? root.dimFg : root.fg
              font.family: Style.font.family
              font.pixelSize: Style.font.body
              font.bold: modelData.isNext
            }

            Text {
              textFormat: Text.PlainText
              text: Model.formatMinutes(modelData.minutes)
              color: modelData.isNext ? Commons.Color.accent
                : modelData.isPast ? root.dimFg : root.fg
              font.family: Style.font.family
              font.pixelSize: Style.font.body
              font.bold: modelData.isNext
            }
          }
        }
      }

      Text {
        width: parent.width
        textFormat: Text.PlainText
        text: strings.t("rightClickHint")
        color: root.dimFg
        font.family: Style.font.family
        font.pixelSize: Style.font.caption
      }

      Button {
        width: parent.width
        text: strings.t("settings")
        foreground: root.fg
        onClicked: {
          root.popupOpen = false
          root.settingsOpen = true
        }
      }
    }
  }

  // ---- settings popup ---------------------------------------------------
  // A KeyboardPanel, not a PopupCard: the settings fields need real
  // keyboard input, and an xdg popup card never receives keys here
  // because the bar surface itself never takes keyboard focus. The
  // today popup above has no text fields, so it stays a PopupCard.

  KeyboardPanel {
    id: settingsPopup
    anchorItem: root
    bar: root.bar
    owner: root
    open: root.settingsOpen
    contentWidth: settingsPopup.fittedContentWidth(Style.space(340))
    contentHeight: settingsPopup.fittedContentHeight(settingsColumn.implicitHeight)

    Column {
      id: settingsColumn
      width: parent.width
      spacing: Style.space(8)

      Text {
        width: parent.width
        textFormat: Text.PlainText
        text: strings.t("settingsTitle")
        color: root.fg
        font.family: Style.font.family
        font.pixelSize: Style.font.subtitle
        font.bold: true
      }

      Text {
        width: parent.width
        textFormat: Text.PlainText
        text: strings.t("settingsHint")
        color: root.dimFg
        font.family: Style.font.family
        font.pixelSize: Style.font.caption
        wrapMode: Text.WordWrap
      }

      Text {
        width: parent.width
        visible: root.settingsError !== ""
        textFormat: Text.PlainText
        text: root.settingsError
        color: Commons.Color.urgent
        font.family: Style.font.family
        font.pixelSize: Style.font.caption
        wrapMode: Text.WordWrap
      }

      RowLayout {
        width: parent.width
        spacing: Style.space(8)

        Text {
          Layout.fillWidth: true
          textFormat: Text.PlainText
          text: strings.t("prayerColumn")
          color: root.dimFg
          font.family: Style.font.family
          font.pixelSize: Style.font.caption
          font.bold: true
        }
        Text {
          Layout.preferredWidth: Style.space(84)
          textFormat: Text.PlainText
          text: strings.t("timeColumn")
          color: root.dimFg
          font.family: Style.font.family
          font.pixelSize: Style.font.caption
          font.bold: true
        }
        Text {
          Layout.preferredWidth: Style.space(52)
          textFormat: Text.PlainText
          text: strings.t("alertsColumn")
          color: root.dimFg
          font.family: Style.font.family
          font.pixelSize: Style.font.caption
          font.bold: true
          horizontalAlignment: Text.AlignHCenter
        }
      }

      Repeater {
        id: timeRepeater
        model: root.timeRows

        RowLayout {
          id: timeRow
          required property var modelData
          readonly property string settingKey: modelData.settingKey
          property alias field: timeField
          width: parent.width
          spacing: Style.space(8)

          Text {
            Layout.fillWidth: true
            textFormat: Text.PlainText
            text: strings.t(modelData.labelKey)
              + (modelData.settingKey === "fridayDhuhr" ? " (" + strings.t("fridayTag") + ")" : "")
            color: root.fg
            font.family: Style.font.family
            font.pixelSize: Style.font.body
            elide: Text.ElideRight
          }

          TextField {
            id: timeField
            Layout.preferredWidth: Style.space(84)
            foreground: root.fg
            accent: Commons.Color.accent
            text: root.timeTextFor(timeRow.settingKey)
            placeholderText: "HH:MM"
            onEditingFinished: root.commitTime(timeRow.settingKey, timeField)
          }

          ToggleSwitch {
            visible: timeRow.modelData.alertsKey !== ""
            Layout.preferredWidth: Style.space(52)
            foreground: root.fg
            accent: Commons.Color.accent
            checked: timeRow.modelData.alertsKey !== "" ? root.cfg.alerts[timeRow.modelData.prayerId] : false
            onToggled: if (timeRow.modelData.alertsKey !== "")
              root.setPrayerAlerts(timeRow.modelData.prayerId, checked)
          }

          Item {
            visible: timeRow.modelData.alertsKey === ""
            Layout.preferredWidth: Style.space(52)
            implicitHeight: 1
          }
        }
      }

      Rectangle {
        width: parent.width
        height: 1
        color: Qt.rgba(root.fg.r, root.fg.g, root.fg.b, 0.12)
      }

      Repeater {
        model: root.globalToggles

        RowLayout {
          id: toggleRow
          required property var modelData
          width: parent.width
          spacing: Style.space(8)

          Text {
            Layout.fillWidth: true
            textFormat: Text.PlainText
            text: strings.t(modelData.labelKey)
            color: root.fg
            font.family: Style.font.family
            font.pixelSize: Style.font.body
            elide: Text.ElideRight
          }

          ToggleSwitch {
            foreground: root.fg
            accent: Commons.Color.accent
            checked: root.cfg[toggleRow.modelData.settingKey]
            onToggled: root.persistToggle(toggleRow.modelData.settingKey, checked)
          }
        }
      }

      RowLayout {
        width: parent.width
        spacing: Style.space(8)

        Text {
          Layout.fillWidth: true
          textFormat: Text.PlainText
          text: strings.t("preMinutes")
          color: root.fg
          font.family: Style.font.family
          font.pixelSize: Style.font.body
        }

        TextField {
          id: minutesField
          Layout.preferredWidth: Style.space(84)
          foreground: root.fg
          accent: Commons.Color.accent
          text: String(root.cfg.preMinutes)
          onEditingFinished: root.commitPreMinutes(minutesField)
        }
      }

      Button {
        width: parent.width
        text: strings.t("done")
        foreground: root.fg
        onClicked: root.close()
      }
    }
  }
}
