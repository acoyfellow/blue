// blue-ux.swift — macOS Accessibility (AX) helper for Messages.app UX:
//   blue-ux typing on   -> stages a space in the Messages.app compose box to show iMessage "..." typing bubble
//   blue-ux typing off  -> clears the staged space
//   blue-ux react <love|like|dislike|laugh|emphasis|question> -> triggers Tapback on the latest message via AX
// Zero private APIs, zero SIP disable.
import ApplicationServices
import AppKit
import Foundation

guard CommandLine.arguments.count >= 3 else {
  fputs("Usage: blue-ux <typing on|off | react love|like|dislike|laugh|emphasis|question>\n", stderr)
  exit(2)
}

let cmd = CommandLine.arguments[1].lowercased()
let arg = CommandLine.arguments[2].lowercased()

guard let app = NSWorkspace.shared.runningApplications.first(where: { $0.bundleIdentifier == "com.apple.MobileSMS" }) else {
  fputs("{\"event\":\"ux_error\",\"error\":\"Messages.app not running\"}\n", stderr)
  exit(1)
}
let axApp = AXUIElementCreateApplication(app.processIdentifier)

var winRef: CFTypeRef?
guard AXUIElementCopyAttributeValue(axApp, kAXWindowsAttribute as CFString, &winRef) == .success,
      let windows = winRef as? [AXUIElement], let mainWin = windows.first else {
  fputs("{\"event\":\"ux_error\",\"error\":\"Messages.app window not found\"}\n", stderr)
  exit(1)
}

func findElements(root: AXUIElement, maxDepth: Int = 24, match: (AXUIElement, String, String) -> Bool) -> [AXUIElement] {
  var hits: [AXUIElement] = []
  func walk(_ el: AXUIElement, _ depth: Int) {
    if depth > maxDepth { return }
    var r: CFTypeRef?; AXUIElementCopyAttributeValue(el, kAXRoleAttribute as CFString, &r)
    let role = r as? String ?? ""
    if role == "AXApplication" && depth > 0 { return }
    var d: CFTypeRef?; AXUIElementCopyAttributeValue(el, kAXDescriptionAttribute as CFString, &d)
    var t: CFTypeRef?; AXUIElementCopyAttributeValue(el, kAXTitleAttribute as CFString, &t)
    var id: CFTypeRef?; AXUIElementCopyAttributeValue(el, kAXIdentifierAttribute as CFString, &id)
    let label = [t as? String, d as? String, id as? String].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " ")
    if match(el, role, label) { hits.append(el) }
    var k: CFTypeRef?
    if AXUIElementCopyAttributeValue(el, kAXChildrenAttribute as CFString, &k) == .success,
       let kids = k as? [AXUIElement] {
      for c in kids { walk(c, depth + 1) }
    }
  }
  walk(root, 0)
  return hits
}

if cmd == "typing" {
  let areas = findElements(root: mainWin) { _, role, label in
    (role == "AXTextArea" || role == "AXTextField") &&
    !label.localizedCaseInsensitiveContains("Search") &&
    !label.localizedCaseInsensitiveContains("To:")
  }
  guard let compose = areas.last else {
    fputs("{\"event\":\"typing_error\",\"error\":\"compose field not found\"}\n", stderr)
    exit(1)
  }
  AXUIElementSetAttributeValue(compose, kAXFocusedAttribute as CFString, kCFBooleanTrue)
  if arg == "on" {
    let err = AXUIElementSetAttributeValue(compose, kAXValueAttribute as CFString, " " as CFString)
    print("{\"event\":\"typing_indicator\",\"state\":\"on\",\"err\":\(err.rawValue)}")
  } else {
    let err = AXUIElementSetAttributeValue(compose, kAXValueAttribute as CFString, "" as CFString)
    print("{\"event\":\"typing_indicator\",\"state\":\"off\",\"err\":\(err.rawValue)}")
  }
  exit(0)
}

if cmd == "react" {
  let map: [String: String] = [
    "love": "Love",
    "heart": "Love",
    "like": "Like",
    "thumbsup": "Like",
    "dislike": "Dislike",
    "laugh": "Laugh",
    "haha": "Laugh",
    "emphasis": "Emphasis",
    "question": "Question"
  ]
  guard let targetName = map[arg] else {
    fputs("{\"event\":\"react_error\",\"error\":\"unknown reaction: \(arg)\"}\n", stderr)
    exit(2)
  }

  let bubbles = findElements(root: mainWin) { _, role, label in
    (role == "AXGroup" || role == "AXTextArea" || role == "AXStaticText") &&
    (label.localizedCaseInsensitiveContains("Balloon") || label.localizedCaseInsensitiveContains("Your iMessage") || label.localizedCaseInsensitiveContains("iMessage"))
  }
  guard let latest = bubbles.last else {
    fputs("{\"event\":\"react_error\",\"error\":\"no message bubble found\"}\n", stderr)
    exit(1)
  }
  app.activate()
  usleep(150_000)
  let menuErr = AXUIElementPerformAction(latest, kAXShowMenuAction as CFString)
  usleep(350_000)

  let buttons = findElements(root: mainWin, maxDepth: 18) { _, role, label in
    (role == "AXButton" || role == "AXMenuItem") && label.localizedCaseInsensitiveContains(targetName)
  }
  if let btn = buttons.first {
    let err = AXUIElementPerformAction(btn, kAXPressAction as CFString)
    print("{\"event\":\"tapback_sent\",\"reaction\":\"\(targetName)\",\"menuErr\":\(menuErr.rawValue),\"pressErr\":\(err.rawValue)}")
    exit(err == .success ? 0 : 1)
  } else {
    fputs("{\"event\":\"react_error\",\"error\":\"tapback button not found\",\"target\":\"\(targetName)\",\"menuErr\":\(menuErr.rawValue)}\n", stderr)
    exit(1)
  }
}

fputs("Unknown command: \(cmd)\n", stderr)
exit(2)
