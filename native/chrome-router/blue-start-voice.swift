import ApplicationServices
import AppKit
import Foundation

// Usage: blue-start-voice [--session <sessionId>] [--no-start]
// Enforces strict single-tab exclusivity for https://my.ax.cloudflare.dev in Google Chrome:
// closes all duplicate my.ax.cloudflare.dev tabs so only ONE thread can ever hold Live Voice Mode.

var targetSession: String? = nil
var noStart = false
var i = 1
while i < CommandLine.arguments.count {
  let arg = CommandLine.arguments[i]
  if arg == "--session", i + 1 < CommandLine.arguments.count {
    targetSession = CommandLine.arguments[i + 1]
    i += 2
  } else if arg == "--no-start" {
    noStart = true
    i += 1
  } else {
    i += 1
  }
}

func enforceSingleMyAxTab(sessionId: String?) {
  let targetUrl = sessionId.map { "https://my.ax.cloudflare.dev/?session=\($0)" } ?? ""
  let script = """
  tell application "Google Chrome"
    set keptTab to missing value
    set keptWin to missing value
    set toClose to {}
    repeat with w in windows
      set tabCount to count of tabs of w
      repeat with idx from tabCount to 1 by -1
        set t to tab idx of w
        set u to URL of t
        if u starts with "https://my.ax.cloudflare.dev" then
          if keptTab is missing value then
            set keptTab to t
            set keptWin to w
          else
            close t
          end if
        end if
      end repeat
    end repeat
    if keptTab is missing value then
      if (count of windows) is 0 then make new window
      set keptWin to front window
      if "\(targetUrl)" is not "" then
        set keptTab to make new tab at end of tabs of keptWin with properties {URL:"\(targetUrl)"}
      else
        set keptTab to make new tab at end of tabs of keptWin with properties {URL:"https://my.ax.cloudflare.dev/"}
      end if
    else if "\(targetUrl)" is not "" then
      if (URL of keptTab) is not "\(targetUrl)" then
        set URL of keptTab to "\(targetUrl)"
      end if
    end if
    set index of keptWin to 1
    repeat with idx from 1 to (count of tabs of keptWin)
      if (tab idx of keptWin) is keptTab then
        set active tab index of keptWin to idx
        exit repeat
      end if
    end repeat
    return URL of keptTab
  end tell
  """
  let proc = Process()
  proc.executableURL = URL(fileURLWithPath: "/usr/bin/osascript")
  proc.arguments = ["-e", script]
  let pipe = Pipe()
  proc.standardOutput = pipe
  proc.standardError = pipe
  try? proc.run()
  proc.waitUntilExit()
  let out = String(data: pipe.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
  print("SINGLE_TAB: \(out)")
}

func clickStart() -> Bool {
  guard let app = NSWorkspace.shared.runningApplications.first(where: { $0.bundleIdentifier == "com.google.Chrome" }) else { return false }
  let axApp = AXUIElementCreateApplication(app.processIdentifier)
  var alreadyListening = false
  var clicked = false
  func walk(_ el: AXUIElement, _ depth: Int) {
    if depth > 25 || clicked || alreadyListening { return }
    var r: CFTypeRef?; AXUIElementCopyAttributeValue(el, kAXRoleAttribute as CFString, &r)
    if (r as? String) == "AXButton" {
      var t: CFTypeRef?; AXUIElementCopyAttributeValue(el, kAXTitleAttribute as CFString, &t)
      var d: CFTypeRef?; AXUIElementCopyAttributeValue(el, kAXDescriptionAttribute as CFString, &d)
      let l = [t as? String, d as? String].compactMap { $0 }.joined(separator: " ")
      if l.localizedCaseInsensitiveContains("End voice conversation") {
        print("ALREADY_LISTENING")
        alreadyListening = true; return
      }
      if l.localizedCaseInsensitiveContains("Start voice conversation") {
        let err = AXUIElementPerformAction(el, kAXPressAction as CFString)
        print("CLICKED_START err=\(err.rawValue)")
        clicked = (err == .success); return
      }
    }
    var k: CFTypeRef?
    if AXUIElementCopyAttributeValue(el, kAXChildrenAttribute as CFString, &k) == .success, let kids = k as? [AXUIElement] {
      for c in kids { walk(c, depth + 1) }
    }
  }
  walk(axApp, 0)
  return clicked || alreadyListening
}

enforceSingleMyAxTab(sessionId: targetSession)
if noStart { exit(0) }
if targetSession != nil { Thread.sleep(forTimeInterval: 3.0) }

for _ in 0..<20 {
  if clickStart() { exit(0) }
  Thread.sleep(forTimeInterval: 1.0)
}
fputs("TIMEOUT_WAITING_FOR_START_VOICE\n", stderr)
exit(1)
