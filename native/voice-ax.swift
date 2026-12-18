// blue-voice-ax: FaceTime ring watcher (owner-only auto-answer) and owner-only outbound call helper.
// Path-4 fix (Air 16 Dec: the AX grant was pinned to an old cdhash fb483543 while the running binary was f4ebd701, so
// the watcher was blind and said nothing):
//   (a) AX trust is checked at startup and every 60 s (AXIsProcessTrusted plus a real AX probe). Each check logs a
//       voice_health line carrying the binary's own cdhash. If untrusted it logs ax_untrusted, waits 30 s (so launchd
//       does not spin), and exits 3, so the launchd job status and health show a non-zero exit instead of a silent, blind loop.
//   (b) Answer is pressed AT MOST ONCE per ring. After the press, the call must show as connected (the FaceTime app
//       exposes an in-call control: End / Leave / End Call, override with BLUE_CONNECTED_LABELS) within 2 s. Otherwise
//       answer_unconfirmed is logged once and that ring is never pressed again. The old code re-pressed every 5 s and
//       wrote state=connected before anything was confirmed.
//   (c) Every ring logs inbound_seen once: answerButton found or not, callerMatch (owner / not_owner / name_only /
//       no_caller_text) and callerHash (sha256 of the normalized caller text, first 12 hex). Logs never carry raw caller
//       text, names or handles. active-call.json (a local state file read by Blue) still carries the owner's
//       normalized handle as `peer`, as before.
// The ring/answer decisions live in WatchCore (pure, no AX). `voice-ax selftest <vectors.json>` runs the shared test
// vectors against it without touching AX or FaceTime; test/voice-ax-core.ts mirrors it for bun tests.
import ApplicationServices
import AppKit
import CryptoKit
import Foundation
import Security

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

func hash12(_ s: String) -> String {
    return String(SHA256.hash(data: Data(s.utf8)).map { String(format: "%02x", $0) }.joined().prefix(12))
}

// ---------- pure classification (mirrored in test/voice-ax-core.ts) ----------

func isHandleLike(_ s: String) -> Bool { return s.contains("@") || digitsOnly(s).count >= 7 }

/// A notification window is a ring if it has Answer/Accept or Decline, or a live (not "Missed ...") FaceTime label.
func ringPresent(texts: [String], hasAnswer: Bool, hasDecline: Bool) -> Bool {
    if hasAnswer || hasDecline { return true }
    return texts.contains { $0.contains("FaceTime") && !$0.hasPrefix("Missed") }
}

struct CallerResult { let match: String; let hash: String?; let peer: String? }

/// owner: some text normalizes to an owner handle. not_owner: a handle-like text that is not an owner.
/// name_only: only display-name text (never answered: no display-name shortcut). no_caller_text: nothing to match.
func classifyCaller(_ texts: [String], owners: Set<String>) -> CallerResult {
    let cands = texts.filter { !$0.contains("FaceTime") }
    if let o = cands.first(where: { owners.contains(normalizeHandle($0)) }) {
        let n = normalizeHandle(o)
        return CallerResult(match: "owner", hash: hash12(n), peer: n)
    }
    if let h = cands.first(where: { isHandleLike($0) }) { return CallerResult(match: "not_owner", hash: hash12(normalizeHandle(h)), peer: nil) }
    if let f = cands.first { return CallerResult(match: "name_only", hash: hash12(normalizeHandle(f)), peer: nil) }
    return CallerResult(match: "no_caller_text", hash: nil, peer: nil)
}

struct RingObs { let answer: Bool; let callerMatch: String; let callerHash: String?; let peer: String?; let callType: String }
enum CoreAction { case log([String: Any]); case press(String); case activeCall([String: Any]) }

/// Ring state machine. t is milliseconds. phase: idle | ringing | pressed | connected | unconfirmed.
struct WatchCore {
    let confirmMs: Double
    let ringGoneMs: Double
    var phase = "idle"
    var ringId: String? = nil
    var ringStart = 0.0, lastSeen = 0.0, pressedAt = 0.0
    var ringCaller: String? = nil
    var ringPeer: String? = nil
    var ringCallType = "FaceTime"
    var ignoredLogged = false
    var rings = 0, presses = 0, answered = 0, unconfirmed = 0

    init(confirmMs: Double = 2000, ringGoneMs: Double = 1500) { self.confirmMs = confirmMs; self.ringGoneMs = ringGoneMs }

    private func orNull(_ h: String?) -> Any { if let v = h { return v }; return NSNull() }

    private func activeCall(_ state: String) -> CoreAction {
        return .activeCall(["callId": ringId ?? "", "direction": "inbound", "peer": orNull(ringPeer),
                            "sessionId": NSNull(), "callType": ringCallType, "state": state])
    }

    private mutating func endRing(_ why: String) -> [CoreAction] {
        let a = CoreAction.log(["event": "ring_ended", "ringId": ringId ?? "", "phase": phase, "why": why,
                                "durationMs": Int(lastSeen - ringStart)])
        phase = "idle"; ringId = nil; ringCaller = nil; ringPeer = nil; ignoredLogged = false
        return [a]
    }

    mutating func step(_ t: Double, ring: RingObs?, connected: Bool) -> [CoreAction] {
        var out: [CoreAction] = []
        if let r = ring {
            // Only an un-pressed ring may be replaced by a different caller; never re-arm a pressed/unconfirmed ring.
            if ringId != nil && phase == "ringing" && r.callerHash != ringCaller { out += endRing("caller_changed") }
            if ringId == nil {
                rings += 1
                ringId = "ring_" + String(Int(t)); ringStart = t; ringCaller = r.callerHash; ringPeer = r.peer
                ringCallType = r.callType; ignoredLogged = false; phase = "ringing"
                out.append(.log(["event": "inbound_seen", "ringId": ringId!, "answerButton": r.answer, "callerMatch": r.callerMatch,
                                 "callerHash": orNull(r.callerHash), "callType": r.callType]))
            }
            lastSeen = t
            if phase == "ringing" {
                if r.callerMatch == "owner" {
                    if r.answer {
                        phase = "pressed"; pressedAt = t; presses += 1; ringPeer = r.peer
                        out.append(.press(ringId!))
                        out.append(activeCall("answering"))
                    }
                } else if !ignoredLogged {
                    ignoredLogged = true
                    out.append(.log(["event": "inbound_ignored_unauthorized", "ringId": ringId!, "callerMatch": r.callerMatch,
                                     "callerHash": orNull(r.callerHash)]))
                }
            }
        }
        if phase == "pressed" {
            if connected {
                phase = "connected"; answered += 1
                out.append(.log(["event": "inbound_answered", "ringId": ringId ?? "", "callerHash": orNull(ringCaller),
                                 "confirmMs": Int(t - pressedAt)]))
                out.append(activeCall("connected"))
            } else if t - pressedAt >= confirmMs {
                phase = "unconfirmed"; unconfirmed += 1
                out.append(.log(["event": "answer_unconfirmed", "ringId": ringId ?? "", "callerHash": orNull(ringCaller),
                                 "waitedMs": Int(t - pressedAt)]))
                out.append(activeCall("answer_unconfirmed"))
            }
        }
        if ring == nil && ringId != nil && phase != "pressed" && t - lastSeen >= ringGoneMs { out += endRing("gone") }
        return out
    }
}

// ---------- selftest: shared vectors, no AX ----------

func runSelftest(_ path: String) -> Int32 {
    guard let data = FileManager.default.contents(atPath: path),
          let root = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else {
        print("{\"event\":\"selftest\",\"ok\":false,\"error\":\"unreadable vectors\"}"); return 1
    }
    var fails: [String] = []
    var checked = 0
    for h in (root["callers"] as? [[String: Any]]) ?? [] {
        let texts = (h["texts"] as? [String]) ?? []
        let owners = Set(((h["owners"] as? [String]) ?? []).map { normalizeHandle($0) })
        let r = classifyCaller(texts, owners: owners)
        let wantHash = h["hash"] as? String
        let wantPeer = h["peer"] as? String
        checked += 1
        if r.match != (h["match"] as? String ?? "") || r.hash != wantHash || r.peer != wantPeer { fails.append("caller:" + (h["name"] as? String ?? "?")) }
    }
    for g in (root["rings"] as? [[String: Any]]) ?? [] {
        checked += 1
        let got = ringPresent(texts: (g["texts"] as? [String]) ?? [], hasAnswer: g["answer"] as? Bool ?? false, hasDecline: g["decline"] as? Bool ?? false)
        if got != (g["present"] as? Bool ?? false) { fails.append("ring:" + (g["name"] as? String ?? "?")) }
    }
    for c in (root["cases"] as? [[String: Any]]) ?? [] {
        checked += 1
        var core = WatchCore()
        var events: [String] = []
        var presses = 0
        for s in (c["steps"] as? [[String: Any]]) ?? [] {
            let t = (s["t"] as? NSNumber)?.doubleValue ?? 0
            var obs: RingObs? = nil
            if let r = s["ring"] as? [String: Any] {
                obs = RingObs(answer: r["answer"] as? Bool ?? false, callerMatch: r["callerMatch"] as? String ?? "no_caller_text",
                              callerHash: r["callerHash"] as? String, peer: r["peer"] as? String, callType: r["callType"] as? String ?? "FaceTime")
            }
            for a in core.step(t, ring: obs, connected: s["connected"] as? Bool ?? false) {
                switch a {
                case .log(let d): events.append(d["event"] as? String ?? "?")
                case .press: presses += 1
                case .activeCall: break
                }
            }
        }
        let want = (c["events"] as? [String]) ?? []
        if events != want || presses != ((c["presses"] as? NSNumber)?.intValue ?? -1) {
            fails.append("case:" + (c["name"] as? String ?? "?") + " got=" + events.joined(separator: ",") + " presses=" + String(presses))
        }
    }
    let ok = fails.isEmpty && checked > 0
    if let d = try? JSONSerialization.data(withJSONObject: ["event": "selftest", "ok": ok, "checked": checked, "fails": fails]),
       let line = String(data: d, encoding: .utf8) { print(line) }
    return ok ? 0 : 1
}

// ---------- AX plumbing ----------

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

func appWindows(_ bundleId: String) -> (found: Bool, err: Int, windows: [AXUIElement]) {
    guard let app = NSWorkspace.shared.runningApplications.first(where: { $0.bundleIdentifier == bundleId }) else { return (false, 0, []) }
    var winVal: CFTypeRef?
    let err = AXUIElementCopyAttributeValue(AXUIElementCreateApplication(app.processIdentifier), kAXWindowsAttribute as CFString, &winVal)
    return (true, Int(err.rawValue), (winVal as? [AXUIElement]) ?? [])
}

let connectedLabels: [String] = (ProcessInfo.processInfo.environment["BLUE_CONNECTED_LABELS"] ?? "End,Leave,End Call")
    .split(separator: ",").map { String($0).trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }

/// Connected = the FaceTime app shows an in-call control. UNVERIFIED labels: calibrate on Air during a test call.
func callConnected() -> Bool {
    let ft = appWindows("com.apple.FaceTime")
    return ft.windows.contains { findButton($0, names: connectedLabels, depth: 0) != nil }
}

/// The running binary's own cdhash (what a TCC grant is pinned to). "unknown" if unreadable.
func selfCdhash() -> String {
    var code: SecCode?
    guard SecCodeCopySelf([], &code) == errSecSuccess, let c = code else { return "unknown" }
    var staticCode: SecStaticCode?
    guard SecCodeCopyStaticCode(c, [], &staticCode) == errSecSuccess, let sc = staticCode else { return "unknown" }
    var info: CFDictionary?
    guard SecCodeCopySigningInformation(sc, SecCSFlags(rawValue: kSecCSSigningInformation), &info) == errSecSuccess,
          let d = info as? [String: Any], let u = d[kSecCodeInfoUnique as String] as? Data else { return "unknown" }
    return u.map { String(format: "%02x", $0) }.joined()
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
        logJson(["event": "call_denied", "targetHash": hash12(norm)], auditPath: auditPath)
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
    logJson(["event": "outbound_open", "callId": callId, "targetHash": hash12(norm), "sessionId": sessionId ?? ""], auditPath: auditPath)

    // macOS FaceTime may show a "Call" confirmation button -- click it if it appears within 4s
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
                        "state": "dialing"
                    ])
                    logJson(["event": "outbound_clicked_call", "callId": callId, "targetHash": hash12(norm), "sessionId": sessionId ?? ""], auditPath: auditPath)
                    return
                }
            }
        }
    }
}

// ---------- main ----------

let args = CommandLine.arguments
let cmd = args.count > 1 ? args[1] : "watch"

if cmd == "selftest" {
    guard args.count > 2 else { fputs("Usage: voice-ax selftest <vectors.json>\n", stderr); exit(2) }
    exit(runSelftest(args[2]))
}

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

let cdhash = selfCdhash()
let startedAt = Date()
var core = WatchCore()

/// AX trust check + health line. Untrusted => ax_untrusted, 30 s pause (launchd throttle), exit 3.
func healthCheck(_ phaseName: String) {
    let trusted = AXIsProcessTrusted()
    let nc = appWindows("com.apple.notificationcenterui")
    logJson(["event": "voice_health", "check": phaseName, "axTrusted": trusted, "cdhash": cdhash, "ncRunning": nc.found,
             "axProbe": nc.err, "phase": core.phase, "rings": core.rings, "presses": core.presses, "answered": core.answered,
             "unconfirmed": core.unconfirmed, "uptimeS": Int(Date().timeIntervalSince(startedAt))], auditPath: auditPath)
    if !trusted {
        logJson(["event": "ax_untrusted", "cdhash": cdhash, "exitCode": 3,
                 "fix": "re-grant Accessibility to this exact binary (grant is pinned to its cdhash)"], auditPath: auditPath)
        Thread.sleep(forTimeInterval: 30)
        exit(3)
    }
}

logJson(["event": "voice_watch_started", "ownersCount": owners.count, "pollMs": 100, "cdhash": cdhash,
         "confirmMs": Int(core.confirmMs), "connectedLabels": connectedLabels], auditPath: auditPath)
healthCheck("startup")

var lastHealth = Date()
while true {
    if Date().timeIntervalSince(lastHealth) >= 60 { healthCheck("periodic"); lastHealth = Date() }
    var obs: RingObs? = nil
    var answerEl: AXUIElement? = nil
    let nc = appWindows("com.apple.notificationcenterui")
    for w in nc.windows {
        var info = RingInfo()
        inspectTree(w, depth: 0, info: &info)
        if ringPresent(texts: info.texts, hasAnswer: info.answerButton != nil, hasDecline: info.declineButton != nil) {
            let c = classifyCaller(info.texts, owners: owners)
            let callType = info.texts.first { $0.contains("FaceTime") && !$0.hasPrefix("Missed") } ?? "FaceTime"
            obs = RingObs(answer: info.answerButton != nil, callerMatch: c.match, callerHash: c.hash, peer: c.peer, callType: callType)
            answerEl = info.answerButton
            break
        }
    }
    let connected = core.phase == "pressed" ? callConnected() : false
    for a in core.step(Date().timeIntervalSince1970 * 1000, ring: obs, connected: connected) {
        switch a {
        case .log(let d):
            logJson(d, auditPath: auditPath)
        case .press(let id):
            // the only Answer press in the watcher; WatchCore emits it at most once per ring
            if let el = answerEl {
                let t0 = Date()
                let err = AXUIElementPerformAction(el, kAXPressAction as CFString)
                logJson(["event": "answer_pressed", "ringId": id, "axError": Int(err.rawValue),
                         "pressMs": Int(Date().timeIntervalSince(t0) * 1000)], auditPath: auditPath)
            } else {
                logJson(["event": "answer_pressed", "ringId": id, "axError": "no_element"], auditPath: auditPath)
            }
        case .activeCall(let d):
            writeActiveCall(d)
        }
    }
    Thread.sleep(forTimeInterval: 0.1)
}
