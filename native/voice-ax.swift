import ApplicationServices
import AppKit
import Foundation

func digitsOnly(_ s: String) -> String {
    let cleaned = s.unicodeScalars.filter { CharacterSet.decimalDigits.contains($0) }
    return String(String.UnicodeScalarView(cleaned))
}

func normalizeHandle(_ s: String) -> String {
    let trimmed = s.trimmingCharacters(in: .whitespacesAndNewlines)
    if trimmed.contains("@") { return trimmed.lowercased() }
    let d = digitsOnly(trimmed)
    if d.count == 10 { return "+1" + d }
    if d.count == 11 && d.hasPrefix("1") { return "+" + d }
    return d.isEmpty ? trimmed.lowercased() : "+" + d
}

func attrString(_ el: AXUIElement, _ attr: String) -> String? {
    var val: CFTypeRef?
    guard AXUIElementCopyAttributeValue(el, attr as CFString, &val) == .success, let v = val else { return nil }
    return v as? String
}

func children(_ el: AXUIElement) -> [AXUIElement] {
    var val: CFTypeRef?
    guard AXUIElementCopyAttributeValue(el, kAXChildrenAttribute as CFString, &val) == .success,
          let arr = val as? [AXUIElement] else { return [] }
    return arr
}

struct RingInfo {
    var texts: [String] = []
    var answerButton: AXUIElement?
    var declineButton: AXUIElement?
}

func inspectTree(_ el: AXUIElement, depth: Int, info: inout RingInfo) {
    if depth > 14 { return }
    let role = attrString(el, kAXRoleAttribute) ?? ""
    let desc = attrString(el, kAXDescriptionAttribute) ?? ""
    let title = attrString(el, kAXTitleAttribute) ?? ""
    let val = attrString(el, kAXValueAttribute) ?? ""
    let label = !desc.isEmpty ? desc : (!title.isEmpty ? title : val)

    if role == kAXStaticTextRole as String && !label.isEmpty {
        info.texts.append(label)
    } else if role == kAXButtonRole as String {
        if label == "Answer" || label == "Accept" {
            info.answerButton = el
        } else if label == "Decline" {
            info.declineButton = el
        }
    }
    for kid in children(el) {
        inspectTree(kid, depth: depth + 1, info: &info)
    }
}

func logJson(_ dict: [String: Any], auditPath: String?) {
    var obj = dict
    obj["ts"] = ISO8601DateFormatter().string(from: Date())
    if let data = try? JSONSerialization.data(withJSONObject: obj),
       let line = String(data: data, encoding: .utf8) {
        print(line)
        fflush(stdout)
        if let path = auditPath {
            let url = URL(fileURLWithPath: path)
            let bytes = (line + "\n").data(using: .utf8)!
            if FileManager.default.fileExists(atPath: path),
               let fh = try? FileHandle(forWritingTo: url) {
                fh.seekToEndOfFile()
                fh.write(bytes)
                try? fh.close()
            } else {
                try? bytes.write(to: url)
            }
        }
    }
}


let activeCallPath = ProcessInfo.processInfo.environment["BLUE_ACTIVE_CALL"]
    ?? (NSHomeDirectory() + "/.config/blue/active-call.json")

func writeActiveCall(_ dict: [String: Any]) {
    var obj = dict
    obj["updatedAt"] = ISO8601DateFormatter().string(from: Date())
    if let data = try? JSONSerialization.data(withJSONObject: obj, options: [.prettyPrinted]) {
        let dir = (activeCallPath as NSString).deletingLastPathComponent
        try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
        try? data.write(to: URL(fileURLWithPath: activeCallPath))
    }
}

func cmdCall(_ target: String, sessionId: String?, owners: Set<String>, auditPath: String?) {
    let norm = normalizeHandle(target)
    guard owners.contains(norm) else {
        logJson(["event": "call_denied", "target": target, "normalized": norm], auditPath: auditPath)
        exit(1)
    }
    let encoded = target.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? target
    guard let url = URL(string: "facetime-audio://\(encoded)") else { exit(1) }
    NSWorkspace.shared.open(url)
    let callId = "call_" + String(Int(Date().timeIntervalSince1970))
    writeActiveCall([
        "callId": callId,
        "direction": "outbound",
        "peer": norm,
        "sessionId": sessionId ?? NSNull(),
        "state": "ringing"
    ])
    logJson(["event": "outbound_open", "callId": callId, "target": norm, "sessionId": sessionId ?? ""], auditPath: auditPath)

    // macOS FaceTime may show a "Call" confirmation button — click it if it appears within 4s
    for _ in 0..<40 {
        Thread.sleep(forTimeInterval: 0.1)
        guard let ft = NSWorkspace.shared.runningApplications.first(where: { $0.bundleIdentifier == "com.apple.notificationcenterui" }) else { continue }
        let appEl = AXUIElementCreateApplication(ft.processIdentifier)
        var winVal: CFTypeRef?
        if AXUIElementCopyAttributeValue(appEl, kAXWindowsAttribute as CFString, &winVal) == .success,
           let wins = winVal as? [AXUIElement] {
            for w in wins {
                if let btn = findButton(w, names: ["Call", "FaceTime Audio"], depth: 0) {
                    AXUIElementPerformAction(btn, kAXPressAction as CFString)
                    writeActiveCall([
                        "callId": callId,
                        "direction": "outbound",
                        "peer": norm,
                        "sessionId": sessionId ?? NSNull(),
                        "state": "connected"
                    ])
                    logJson(["event": "outbound_clicked_call", "callId": callId, "target": norm, "sessionId": sessionId ?? ""], auditPath: auditPath)
                    return
                }
            }
        }
    }
}

func findButton(_ el: AXUIElement, names: [String], depth: Int) -> AXUIElement? {
    if depth > 14 { return nil }
    let role = attrString(el, kAXRoleAttribute) ?? ""
    if role == kAXButtonRole as String {
        let desc = attrString(el, kAXDescriptionAttribute) ?? ""
        let title = attrString(el, kAXTitleAttribute) ?? ""
        if names.contains(desc) || names.contains(title) { return el }
    }
    for kid in children(el) {
        if let found = findButton(kid, names: names, depth: depth + 1) { return found }
    }
    return nil
}

let args = CommandLine.arguments
let cmd = args.count > 1 ? args[1] : "watch"
let envOwners = (ProcessInfo.processInfo.environment["BLUE_OWNERS"] ?? "")
    .split(separator: ",")
    .map { normalizeHandle(String($0)) }
    .filter { !$0.isEmpty }
let owners = Set(envOwners)
let auditPath = ProcessInfo.processInfo.environment["BLUE_VOICE_AUDIT"]

if owners.isEmpty {
    fputs("error: set BLUE_OWNERS (e.g. BLUE_OWNERS=+12152601407) so blue-voice-ax fails closed\n", stderr)
    exit(2)
}

if cmd == "call" {
    guard args.count > 2 else { fputs("Usage: voice-ax call <handle> [--session <id>]\n", stderr); exit(2) }
    var sessionId: String? = nil
    if let idx = args.firstIndex(of: "--session"), idx + 1 < args.count {
        sessionId = args[idx + 1]
    }
    cmdCall(args[2], sessionId: sessionId, owners: owners, auditPath: auditPath)
    exit(0)
}

logJson(["event": "voice_watch_started", "owners": Array(owners), "pollMs": 100], auditPath: auditPath)

var lastHandledAt = Date.distantPast
while true {
    if let nc = NSWorkspace.shared.runningApplications.first(where: { $0.bundleIdentifier == "com.apple.notificationcenterui" }) {
        let appEl = AXUIElementCreateApplication(nc.processIdentifier)
        var winVal: CFTypeRef?
        if AXUIElementCopyAttributeValue(appEl, kAXWindowsAttribute as CFString, &winVal) == .success,
           let wins = winVal as? [AXUIElement] {
            for w in wins {
                var info = RingInfo()
                inspectTree(w, depth: 0, info: &info)
                if let answerBtn = info.answerButton, Date().timeIntervalSince(lastHandledAt) > 5.0 {
                    let matchedOwner = info.texts.first { owners.contains(normalizeHandle($0)) }
                    let callType = info.texts.first { $0.contains("FaceTime") } ?? "FaceTime"
                    if let caller = matchedOwner {
                        let t0 = Date()
                        let err = AXUIElementPerformAction(answerBtn, kAXPressAction as CFString)
                        let ms = Int(Date().timeIntervalSince(t0) * 1000)
                        lastHandledAt = Date()
                        let callId = "call_" + String(Int(Date().timeIntervalSince1970))
                        writeActiveCall([
                            "callId": callId,
                            "direction": "inbound",
                            "peer": normalizeHandle(caller),
                            "sessionId": NSNull(),
                            "callType": callType,
                            "state": "connected"
                        ])
                        logJson([
                            "event": "inbound_answered",
                            "callId": callId,
                            "caller": normalizeHandle(caller),
                            "callType": callType,
                            "axError": err.rawValue,
                            "pressMs": ms
                        ], auditPath: auditPath)
                    } else {
                        lastHandledAt = Date()
                        logJson([
                            "event": "inbound_ignored_unauthorized",
                            "texts": info.texts
                        ], auditPath: auditPath)
                    }
                }
            }
        }
    }
    Thread.sleep(forTimeInterval: 0.1)
}
