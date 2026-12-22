// pv-capture: PokerVision's macOS capture helper.
//
// Captures ONE window chosen by the user (ScreenCaptureKit), streams preview
// frames and statistics to its parent as NDJSON on stdout, and records the
// window to an H.264 MP4 plus a per-frame timestamp sidecar (NDJSON).
//
// Safety properties:
// - It only captures the window id it is given; it never captures a display.
// - It records only after an explicit `start_recording` command on stdin.
// - It exits (finalising any recording) when stdin closes, so it cannot outlive
//   the app that started it and cannot record in the background.
//
// Subcommands:
//   pv-capture permission                 -> {"type":"permission","granted":bool}
//   pv-capture request-permission         -> asks macOS once, then reports as above
//   pv-capture list-windows               -> {"type":"windows","windows":[...]}
//   pv-capture capture --window-id N [--max-fps 30] [--preview-fps 4] [--preview-max-width 960]
//   pv-capture selftest-writer --out FILE.mp4 --timestamps FILE.ndjson
//        (synthetic frames, used only by the automated writer test; NOT capture evidence)

import AVFoundation
import AppKit
import CoreGraphics
import CoreImage
import CoreMedia
import Foundation
import ImageIO
import QuartzCore
import ScreenCaptureKit

// MARK: - Output

enum Out {
    private static let lock = NSLock()

    static func emit(_ object: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: object, options: []) else { return }
        lock.lock()
        FileHandle.standardOutput.write(data)
        FileHandle.standardOutput.write(Data([0x0A]))
        lock.unlock()
    }

    static func error(_ code: String, _ message: String) {
        emit(["type": "error", "code": code, "message": message])
    }
}

func fail(_ code: String, _ message: String) -> Never {
    Out.error(code, message)
    exit(1)
}

func argValue(_ name: String) -> String? {
    let args = CommandLine.arguments
    guard let index = args.firstIndex(of: name), index + 1 < args.count else { return nil }
    return args[index + 1]
}

func evenSize(_ value: Double) -> Int {
    let rounded = max(2, Int(value.rounded()))
    return rounded - rounded % 2
}

func processCpuSeconds() -> Double {
    var usage = rusage()
    getrusage(RUSAGE_SELF, &usage)
    let user = Double(usage.ru_utime.tv_sec) + Double(usage.ru_utime.tv_usec) / 1_000_000
    let system = Double(usage.ru_stime.tv_sec) + Double(usage.ru_stime.tv_usec) / 1_000_000
    return user + system
}

/// Full error description including domain, code and underlying errors,
/// because AVFoundation's localized text is often just "could not be completed".
func describe(_ error: Error?) -> String {
    guard let error else { return "unknown error" }
    var parts: [String] = []
    var current: NSError? = error as NSError
    while let e = current, parts.count < 4 {
        parts.append("\(e.domain) \(e.code): \(e.localizedDescription)")
        current = e.userInfo[NSUnderlyingErrorKey] as? NSError
    }
    return parts.joined(separator: " <- ")
}

/// Converts a host-clock time (ScreenCaptureKit timestamps) to Unix wall-clock
/// milliseconds. The offset is measured at each call, not once at start-up,
/// because the host clock stops while the Mac sleeps and a fixed offset would
/// label every frame after a sleep with a time that is too early.
func wallClockMs(forHostTime hostSeconds: Double) -> Double {
    let offset = Date().timeIntervalSince1970 - CACurrentMediaTime()
    return ((hostSeconds + offset) * 1000).rounded()
}

// MARK: - Timeline

// ScreenCaptureKit timestamps use the host clock (mach_absolute_time), which
// stops while the Mac sleeps. The recording timeline adds the time spent asleep
// (mach_continuous_time - mach_absolute_time), so video time, ptsSec and
// wall-clock time all advance together and a sleep shows up as a real gap.
private let timebase: mach_timebase_info_data_t = {
    var info = mach_timebase_info_data_t()
    mach_timebase_info(&info)
    return info
}()

func ticksToSeconds(_ ticks: UInt64) -> Double {
    Double(ticks) * Double(timebase.numer) / Double(timebase.denom) / 1_000_000_000
}

/// Seconds the Mac has spent asleep since boot.
func sleepOffsetSeconds() -> Double {
    let continuous = mach_continuous_time()
    let absolute = mach_absolute_time()
    return continuous > absolute ? ticksToSeconds(continuous - absolute) : 0
}

/// Converts a host-clock time to the sleep-inclusive recording timeline.
func timelineTime(forHost host: CMTime) -> CMTime {
    host + CMTime(seconds: sleepOffsetSeconds(), preferredTimescale: 1_000_000_000)
}

func hostNow() -> CMTime { CMClockGetTime(CMClockGetHostTimeClock()) }

// MARK: - Recorder

final class Recorder {
    let videoURL: URL
    let timestampsURL: URL
    let width: Int
    let height: Int
    let fps: Int

    private let writer: AVAssetWriter
    private let input: AVAssetWriterInput
    private let adaptor: AVAssetWriterInputPixelBufferAdaptor
    private let timestamps: FileHandle
    let eventsURL: URL
    private let events: FileHandle
    private var firstPts: CMTime?
    private var lastPts: CMTime?
    private var lastWallMs: Double?
    /// Intervals longer than `gapThresholdSec` with no new frame. macOS sends no
    /// frame when nothing changes, so a gap is not necessarily an interruption;
    /// the events file says why frames stopped when the system reported it.
    private(set) var gaps: [[String: Any]] = []
    let gapThresholdSec = 1.0
    private(set) var framesWritten = 0
    private(set) var framesDropped = 0
    private(set) var failure: String?
    var isReady: Bool { input.isReadyForMoreMediaData }

    init(videoURL: URL, timestampsURL: URL, width: Int, height: Int, fps: Int, fragmentSeconds: Double? = nil) throws {
        self.videoURL = videoURL
        self.timestampsURL = timestampsURL
        self.width = width
        self.height = height
        self.fps = fps

        let fm = FileManager.default
        try fm.createDirectory(at: videoURL.deletingLastPathComponent(), withIntermediateDirectories: true)
        if fm.fileExists(atPath: videoURL.path) || fm.fileExists(atPath: timestampsURL.path) {
            throw NSError(domain: "pv-capture", code: 1, userInfo: [NSLocalizedDescriptionKey: "Output file already exists"])
        }

        let isMov = videoURL.pathExtension.lowercased() == "mov"
        writer = try AVAssetWriter(outputURL: videoURL, fileType: isMov ? .mov : .mp4)
        // Optional fragmented writing (QuickTime .mov only): a file interrupted
        // by a crash stays playable up to the last fragment.
        if isMov, let fragmentSeconds, fragmentSeconds > 0 {
            writer.movieFragmentInterval = CMTime(seconds: fragmentSeconds, preferredTimescale: 600)
        }
        // Fragmented MP4 (movieFragmentInterval) is deliberately NOT used: with
        // ScreenCaptureKit frames it made the writer fail with
        // AVFoundationErrorDomain -11800 / OSStatus -16341 after 22-40 s in
        // testing (2026-12-08), while unfragmented writing ran 4+ minutes clean.
        // Trade-off: if this process is killed hard (SIGKILL, crash), the file
        // is not finalised. Normal stops, window close, SIGTERM and parent exit
        // all finalise it.

        let bitrate = max(2_000_000, min(20_000_000, width * height * 4))
        let settings: [String: Any] = [
            AVVideoCodecKey: AVVideoCodecType.h264,
            AVVideoWidthKey: width,
            AVVideoHeightKey: height,
            AVVideoCompressionPropertiesKey: [
                AVVideoAverageBitRateKey: bitrate,
                AVVideoMaxKeyFrameIntervalKey: fps * 2,
                AVVideoExpectedSourceFrameRateKey: fps,
                AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel,
            ],
        ]
        input = AVAssetWriterInput(mediaType: .video, outputSettings: settings)
        input.expectsMediaDataInRealTime = true
        adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: nil)
        guard writer.canAdd(input) else {
            throw NSError(domain: "pv-capture", code: 2, userInfo: [NSLocalizedDescriptionKey: "Cannot add video input"])
        }
        writer.add(input)

        guard fm.createFile(atPath: timestampsURL.path, contents: nil) else {
            throw NSError(domain: "pv-capture", code: 3, userInfo: [NSLocalizedDescriptionKey: "Cannot create timestamps file"])
        }
        timestamps = try FileHandle(forWritingTo: timestampsURL)

        eventsURL = timestampsURL.deletingPathExtension().deletingPathExtension().appendingPathExtension("events.ndjson")
        guard fm.createFile(atPath: eventsURL.path, contents: nil) else {
            throw NSError(domain: "pv-capture", code: 4, userInfo: [NSLocalizedDescriptionKey: "Cannot create events file"])
        }
        events = try FileHandle(forWritingTo: eventsURL)
        logEvent("recordingStarted")
    }

    /// Writes a session event (lock, sleep, window closed, ...) with the
    /// wall-clock time and the position on the recording timeline.
    func logEvent(_ type: String, _ extra: [String: Any] = [:]) {
        var line = extra
        line["event"] = type
        line["wallClockMs"] = (Date().timeIntervalSince1970 * 1000).rounded()
        if let firstPts { line["ptsSec"] = CMTimeGetSeconds(timelineTime(forHost: hostNow()) - firstPts) }
        line["framesWrittenSoFar"] = framesWritten
        if let data = try? JSONSerialization.data(withJSONObject: line) {
            events.write(data)
            events.write(Data([0x0A]))
        }
    }

    /// Appends one captured frame. `hostPts` is in the host clock; it is moved
    /// onto the sleep-inclusive recording timeline before writing.
    func append(_ pixelBuffer: CVPixelBuffer, pts hostPts: CMTime) {
        if failure != nil { return }
        let pts = timelineTime(forHost: hostPts)
        if firstPts == nil {
            guard writer.startWriting() else {
                failure = "Writer could not start: " + describe(writer.error)
                return
            }
            writer.startSession(atSourceTime: pts)
            firstPts = pts
        }
        guard let firstPts, pts > (lastPts ?? .negativeInfinity) else { return }
        guard input.isReadyForMoreMediaData else {
            framesDropped += 1
            return
        }
        if adaptor.append(pixelBuffer, withPresentationTime: pts) {
            let index = framesWritten
            framesWritten += 1
            let wall = wallClockMs(forHostTime: CMTimeGetSeconds(hostPts))
            if let lastPts, let lastWallMs, CMTimeGetSeconds(pts - lastPts) > gapThresholdSec {
                gaps.append([
                    "afterFrame": index - 1,
                    "beforeFrame": index,
                    "startPtsSec": CMTimeGetSeconds(lastPts - firstPts),
                    "endPtsSec": CMTimeGetSeconds(pts - firstPts),
                    "durationSec": CMTimeGetSeconds(pts - lastPts),
                    "startWallClockMs": lastWallMs,
                    "endWallClockMs": wall,
                ])
            }
            lastPts = pts
            lastWallMs = wall
            let line: [String: Any] = [
                "frame": index,
                "ptsSec": CMTimeGetSeconds(pts - firstPts),
                "hostTimeSec": CMTimeGetSeconds(hostPts),
                "wallClockMs": wall,
                "width": CVPixelBufferGetWidth(pixelBuffer),
                "height": CVPixelBufferGetHeight(pixelBuffer),
            ]
            if let data = try? JSONSerialization.data(withJSONObject: line) {
                timestamps.write(data)
                timestamps.write(Data([0x0A]))
            }
        } else {
            framesDropped += 1
            if writer.status == .failed {
                failure = "Writer failed at frame \(framesWritten): " + describe(writer.error)
            }
        }
    }

    private func stoppedResult(durationSec: Double, playable: Bool, error: String?) -> [String: Any] {
        var result: [String: Any] = [
            "type": "recordingStopped",
            "videoPath": videoURL.path,
            "timestampsPath": timestampsURL.path,
            "framesWritten": framesWritten,
            "framesDropped": framesDropped,
            "durationSec": durationSec,
            "width": width,
            "height": height,
            "playable": playable,
            "eventsPath": eventsURL.path,
            "gaps": gaps,
        ]
        if let error { result["error"] = error }
        if let size = (try? FileManager.default.attributesOfItem(atPath: videoURL.path))?[.size] as? NSNumber {
            result["bytes"] = size.intValue
        }
        return result
    }

    /// Finishes the file. `endPts` (host clock) extends the last frame so the
    /// video duration matches the time the user actually recorded.
    func finish(endPts hostEnd: CMTime?, completion: @escaping ([String: Any]) -> Void) {
        logEvent("recordingStopped")
        try? timestamps.close()
        try? events.close()
        let endPts = hostEnd.map { timelineTime(forHost: $0) }
        guard let firstPts else {
            writer.cancelWriting()
            try? FileManager.default.removeItem(at: videoURL)
            completion(stoppedResult(durationSec: 0, playable: false, error: failure ?? "No frames were captured while recording"))
            return
        }
        guard writer.status == .writing else {
            // The writer failed mid-recording. Keep the file and the timestamps
            // for diagnosis; report it as not playable.
            let duration = CMTimeGetSeconds((lastPts ?? firstPts) - firstPts)
            completion(stoppedResult(
                durationSec: duration, playable: false,
                error: (failure ?? describe(writer.error)) + ". The partial file was kept for diagnosis but is probably not playable."))
            return
        }
        input.markAsFinished()
        let end = max(endPts ?? lastPts ?? firstPts, lastPts ?? firstPts)
        writer.endSession(atSourceTime: end)
        let written = framesWritten
        let dropped = framesDropped
        let writer = self.writer, videoURL = self.videoURL, timestampsURL = self.timestampsURL
        let width = self.width, height = self.height, failure = self.failure
        let eventsPath = eventsURL.path, gaps = self.gaps
        writer.finishWriting {
            let ok = writer.status == .completed
            var result: [String: Any] = [
                "type": "recordingStopped",
                "videoPath": videoURL.path,
                "timestampsPath": timestampsURL.path,
                "framesWritten": written,
                "framesDropped": dropped,
                "durationSec": CMTimeGetSeconds(end - firstPts),
                "width": width,
                "height": height,
                "playable": ok,
                "eventsPath": eventsPath,
                "gaps": gaps,
            ]
            if !ok { result["error"] = failure ?? describe(writer.error) }
            if let size = (try? FileManager.default.attributesOfItem(atPath: videoURL.path))?[.size] as? NSNumber {
                result["bytes"] = size.intValue
            }
            completion(result)
        }
    }
}

// MARK: - Capture session

final class CaptureSession: NSObject, SCStreamOutput, SCStreamDelegate {
    let windowId: CGWindowID
    let maxFps: Int
    let previewInterval: Double
    let previewMaxWidth: Int

    private let queue = DispatchQueue(label: "pokervision.capture")
    private let ciContext = CIContext(options: [.cacheIntermediates: false])
    private var stream: SCStream?
    private var recorder: Recorder?
    private var width = 0
    private var height = 0
    private var shuttingDown = false

    // Statistics
    private var framesComplete = 0
    private var framesIdle = 0
    private var framesInInterval = 0
    private var lastStatsTime = CACurrentMediaTime()
    private var lastCpu = processCpuSeconds()
    private var lastPreviewTime = 0.0
    private var lastFrameWallTime = 0.0
    private var recordingStartWall = 0.0

    init(windowId: CGWindowID, maxFps: Int, previewFps: Double, previewMaxWidth: Int) {
        self.windowId = windowId
        self.maxFps = maxFps
        self.previewInterval = 1.0 / previewFps
        self.previewMaxWidth = previewMaxWidth
    }

    func start() async {
        do {
            let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: false)
            guard let window = content.windows.first(where: { $0.windowID == windowId }) else {
                fail("window_not_found", "The selected window no longer exists.")
            }
            let filter = SCContentFilter(desktopIndependentWindow: window)
            let scale = Double(filter.pointPixelScale)
            width = evenSize(Double(filter.contentRect.width) * scale)
            height = evenSize(Double(filter.contentRect.height) * scale)

            let config = SCStreamConfiguration()
            config.width = width
            config.height = height
            config.minimumFrameInterval = CMTime(value: 1, timescale: CMTimeScale(maxFps))
            config.pixelFormat = kCVPixelFormatType_32BGRA
            config.showsCursor = false
            config.capturesAudio = false
            config.queueDepth = 6

            let stream = SCStream(filter: filter, configuration: config, delegate: self)
            try stream.addStreamOutput(self, type: .screen, sampleHandlerQueue: queue)
            try await stream.startCapture()
            self.stream = stream
            Out.emit([
                "type": "started",
                "windowId": Int(windowId),
                "width": width,
                "height": height,
                "maxFps": maxFps,
            ])
            startWatchdog()
        } catch {
            let code = CGPreflightScreenCaptureAccess() ? "capture_failed" : "permission_denied"
            fail(code, error.localizedDescription)
        }
    }

    // Closed-window detection that does not depend on the stream reporting it.
    private func startWatchdog() {
        let timer = DispatchSource.makeTimerSource(queue: queue)
        timer.schedule(deadline: .now() + 1, repeating: 1)
        timer.setEventHandler { [weak self] in
            guard let self, !self.shuttingDown else { return }
            // Display sleep is polled: the workspace notification did not
            // arrive in testing (2026-12-08) while the screen was locked.
            let asleep = CGDisplayIsAsleep(CGMainDisplayID()) != 0
            if asleep != self.displayAsleep {
                self.displayAsleep = asleep
                let label = asleep ? "displayAsleep" : "displayAwake"
                Out.emit(["type": "systemEvent", "event": label, "wallClockMs": (Date().timeIntervalSince1970 * 1000).rounded()])
                self.recorder?.logEvent(label)
            }
            if !self.windowExists() {
                Out.emit(["type": "windowClosed", "windowId": Int(self.windowId)])
                self.shutdown(reason: "window_closed")
            }
        }
        timer.resume()
        watchdog = timer
    }
    private var watchdog: DispatchSourceTimer?
    private var displayAsleep = false
    private var systemObservers: [(NotificationCenter, NSObjectProtocol)] = []

    /// Logs macOS events that stop or resume frame delivery. ScreenCaptureKit
    /// sends no frames while the screen is locked, the display sleeps or the Mac
    /// sleeps; nothing is synthesised for those periods. The events explain the
    /// gaps in the recording and are written to the recording's events file.
    func observeSystemEvents() {
        let workspace = NSWorkspace.shared.notificationCenter
        let distributed = DistributedNotificationCenter.default()
        let watched: [(NotificationCenter, String, String)] = [
            (workspace, NSWorkspace.willSleepNotification.rawValue, "systemWillSleep"),
            (workspace, NSWorkspace.didWakeNotification.rawValue, "systemDidWake"),
            (workspace, NSWorkspace.screensDidSleepNotification.rawValue, "displaySleep"),
            (workspace, NSWorkspace.screensDidWakeNotification.rawValue, "displayWake"),
            (workspace, NSWorkspace.sessionDidResignActiveNotification.rawValue, "sessionInactive"),
            (workspace, NSWorkspace.sessionDidBecomeActiveNotification.rawValue, "sessionActive"),
            (distributed, "com.apple.screenIsLocked", "screenLocked"),
            (distributed, "com.apple.screenIsUnlocked", "screenUnlocked"),
        ]
        for (center, name, label) in watched {
            let token = center.addObserver(forName: Notification.Name(name), object: nil, queue: nil) { [weak self] _ in
                guard let self else { return }
                self.queue.async {
                    Out.emit(["type": "systemEvent", "event": label, "wallClockMs": (Date().timeIntervalSince1970 * 1000).rounded()])
                    self.recorder?.logEvent(label)
                }
            }
            systemObservers.append((center, token))
        }
    }

    private func windowExists() -> Bool {
        let info = CGWindowListCopyWindowInfo([.optionIncludingWindow], windowId) as? [[String: Any]] ?? []
        return !info.isEmpty
    }

    // MARK: SCStreamOutput

    func stream(_ stream: SCStream, didOutputSampleBuffer sampleBuffer: CMSampleBuffer, of type: SCStreamOutputType) {
        guard type == .screen, sampleBuffer.isValid, !shuttingDown else { return }
        guard
            let attachments = CMSampleBufferGetSampleAttachmentsArray(sampleBuffer, createIfNecessary: false) as? [[SCStreamFrameInfo: Any]],
            let rawStatus = attachments.first?[.status] as? Int,
            let status = SCFrameStatus(rawValue: rawStatus)
        else { return }
        guard status == .complete, let pixelBuffer = CMSampleBufferGetImageBuffer(sampleBuffer) else {
            if status == .idle { framesIdle += 1 }
            emitStatsIfDue()
            return
        }

        let pts = CMSampleBufferGetPresentationTimeStamp(sampleBuffer)
        framesComplete += 1
        framesInInterval += 1
        lastFrameWallTime = CACurrentMediaTime()
        recorder?.append(pixelBuffer, pts: pts)
        if let failure = recorder?.failure {
            Out.error("recording_failed", failure)
            stopRecording()
        }

        let now = CACurrentMediaTime()
        if now - lastPreviewTime >= previewInterval {
            lastPreviewTime = now
            emitPreview(pixelBuffer, pts: pts)
        }
        emitStatsIfDue()
    }

    // MARK: SCStreamDelegate

    func stream(_ stream: SCStream, didStopWithError error: Error) {
        queue.async {
            guard !self.shuttingDown else { return }
            // ScreenCaptureKit often reports a closed window as a stream error
            // (-3815) before the watchdog notices; report it as a closed window.
            if !self.windowExists() {
                Out.emit(["type": "windowClosed", "windowId": Int(self.windowId)])
                self.shutdown(reason: "window_closed")
                return
            }
            Out.error("capture_interrupted", describe(error))
            self.shutdown(reason: "interrupted")
        }
    }

    // MARK: Preview and stats

    private func emitPreview(_ pixelBuffer: CVPixelBuffer, pts: CMTime) {
        var image = CIImage(cvPixelBuffer: pixelBuffer)
        let sourceWidth = Double(CVPixelBufferGetWidth(pixelBuffer))
        if sourceWidth > Double(previewMaxWidth) {
            let s = Double(previewMaxWidth) / sourceWidth
            image = image.transformed(by: CGAffineTransform(scaleX: s, y: s))
        }
        guard
            let colorSpace = CGColorSpace(name: CGColorSpace.sRGB),
            let jpeg = ciContext.jpegRepresentation(
                of: image, colorSpace: colorSpace,
                options: [CIImageRepresentationOption(rawValue: kCGImageDestinationLossyCompressionQuality as String): 0.6])
        else { return }
        Out.emit([
            "type": "preview",
            "jpegBase64": jpeg.base64EncodedString(),
            "hostTimeSec": CMTimeGetSeconds(pts),
            "frameIndex": framesComplete - 1,
        ])
    }

    private func emitStatsIfDue() {
        let now = CACurrentMediaTime()
        let elapsed = now - lastStatsTime
        guard elapsed >= 1 else { return }
        let cpu = processCpuSeconds()
        var stats: [String: Any] = [
            "type": "stats",
            "fps": Double(framesInInterval) / elapsed,
            "width": width,
            "height": height,
            "framesCaptured": framesComplete,
            "framesIdle": framesIdle,
            "helperCpuPercent": (cpu - lastCpu) / elapsed * 100,
            "secondsSinceLastFrame": lastFrameWallTime > 0 ? now - lastFrameWallTime : -1,
        ]
        if let recorder {
            stats["recording"] = true
            stats["recordingSeconds"] = now - recordingStartWall
            stats["framesWritten"] = recorder.framesWritten
            stats["framesDropped"] = recorder.framesDropped
        } else {
            stats["recording"] = false
        }
        Out.emit(stats)
        framesInInterval = 0
        lastStatsTime = now
        lastCpu = cpu
    }

    // MARK: Commands (always run on `queue`)

    func handle(command: [String: Any]) {
        queue.async {
            switch command["cmd"] as? String {
            case "start_recording":
                guard let video = command["videoPath"] as? String, let ts = command["timestampsPath"] as? String else {
                    Out.error("bad_command", "start_recording needs videoPath and timestampsPath")
                    return
                }
                self.startRecording(video: video, timestamps: ts, fragmentSeconds: command["fragmentSeconds"] as? Double)
            case "stop_recording":
                self.stopRecording()
            case "stop":
                self.shutdown(reason: "requested")
            default:
                Out.error("bad_command", "Unknown command")
            }
        }
    }

    private func startRecording(video: String, timestamps: String, fragmentSeconds: Double?) {
        guard recorder == nil else {
            Out.error("already_recording", "A recording is already in progress")
            return
        }
        guard width > 0 else {
            Out.error("not_started", "Capture has not started yet")
            return
        }
        do {
            recorder = try Recorder(
                videoURL: URL(fileURLWithPath: video), timestampsURL: URL(fileURLWithPath: timestamps),
                width: width, height: height, fps: maxFps, fragmentSeconds: fragmentSeconds)
            recordingStartWall = CACurrentMediaTime()
            Out.emit(["type": "recordingStarted", "videoPath": video, "timestampsPath": timestamps, "width": width, "height": height])
        } catch {
            Out.error("recording_failed", describe(error))
        }
    }

    private func stopRecording(then: (() -> Void)? = nil) {
        guard let recorder else {
            then?()
            return
        }
        self.recorder = nil
        let endPts = CMClockGetTime(CMClockGetHostTimeClock())
        recorder.finish(endPts: endPts) { result in
            Out.emit(result)
            then?()
        }
    }

    func shutdown(reason: String) {
        if shuttingDown { return }
        shuttingDown = true
        watchdog?.cancel()
        stopRecording {
            let finish = {
                Out.emit(["type": "stopped", "reason": reason])
                exit(0)
            }
            if let stream = self.stream {
                stream.stopCapture { _ in finish() }
            } else {
                finish()
            }
        }
    }
}

// MARK: - Subcommands

func listWindows() async {
    do {
        let content = try await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: true)
        let windows: [[String: Any]] = content.windows
            .filter { $0.windowLayer == 0 && $0.frame.width >= 64 && $0.frame.height >= 64 && $0.owningApplication != nil }
            .map { w in
                [
                    "id": Int(w.windowID),
                    "title": w.title ?? "",
                    "appName": w.owningApplication?.applicationName ?? "",
                    "bundleId": w.owningApplication?.bundleIdentifier ?? "",
                    "pid": Int(w.owningApplication?.processID ?? 0),
                    "width": Int(w.frame.width),
                    "height": Int(w.frame.height),
                    "isOnScreen": w.isOnScreen,
                ]
            }
        Out.emit(["type": "windows", "windows": windows])
        exit(0)
    } catch {
        let code = CGPreflightScreenCaptureAccess() ? "list_failed" : "permission_denied"
        fail(code, error.localizedDescription)
    }
}

func runCapture() {
    guard let idText = argValue("--window-id"), let id = UInt32(idText), id > 0 else {
        fail("bad_arguments", "--window-id is required")
    }
    let maxFps = min(60, max(1, Int(argValue("--max-fps") ?? "30") ?? 30))
    let previewFps = min(15, max(0.5, Double(argValue("--preview-fps") ?? "4") ?? 4))
    let previewMaxWidth = min(1920, max(160, Int(argValue("--preview-max-width") ?? "960") ?? 960))
    let session = CaptureSession(windowId: id, maxFps: maxFps, previewFps: previewFps, previewMaxWidth: previewMaxWidth)

    // Commands on stdin, one JSON object per line. EOF means the parent is gone.
    Thread.detachNewThread {
        while let line = readLine() {
            guard let data = line.data(using: .utf8),
                let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
            else {
                Out.error("bad_command", "Command is not a JSON object")
                continue
            }
            session.handle(command: object)
        }
        session.handle(command: ["cmd": "stop"])
    }

    // Graceful stop on SIGTERM/SIGINT so recordings are finalised.
    for sig in [SIGTERM, SIGINT] {
        signal(sig, SIG_IGN)
        let source = DispatchSource.makeSignalSource(signal: sig, queue: .main)
        source.setEventHandler { session.handle(command: ["cmd": "stop"]) }
        source.resume()
        signalSources.append(source)
    }

    session.observeSystemEvents()
    Task { await session.start() }
    // A CFRunLoop (not dispatchMain) so that workspace and distributed
    // notifications (sleep, wake, screen lock) are delivered. It also drains
    // the main dispatch queue.
    CFRunLoopRun()
}
var signalSources: [DispatchSourceSignal] = []

func selftestWriter() {
    guard let out = argValue("--out"), let ts = argValue("--timestamps") else {
        fail("bad_arguments", "--out and --timestamps are required")
    }
    let width = 320, height = 240, fps = 30, frames = 60
    do {
        let recorder = try Recorder(
            videoURL: URL(fileURLWithPath: out), timestampsURL: URL(fileURLWithPath: ts),
            width: width, height: height, fps: fps)
        let start = CMClockGetTime(CMClockGetHostTimeClock())
        for i in 0..<frames {
            var buffer: CVPixelBuffer?
            CVPixelBufferCreate(kCFAllocatorDefault, width, height, kCVPixelFormatType_32BGRA, nil, &buffer)
            guard let buffer else { fail("selftest_failed", "Could not create a pixel buffer") }
            CVPixelBufferLockBaseAddress(buffer, [])
            if let base = CVPixelBufferGetBaseAddress(buffer) {
                memset(base, Int32(i * 4 % 255), CVPixelBufferGetDataSize(buffer))
            }
            CVPixelBufferUnlockBaseAddress(buffer, [])
            if i > 0 { while !recorder.isReady && recorder.failure == nil { usleep(1000) } }
            recorder.append(buffer, pts: start + CMTime(value: CMTimeValue(i), timescale: CMTimeScale(fps)))
            if let failure = recorder.failure { fail("selftest_failed", failure) }
        }
        let done = DispatchSemaphore(value: 0)
        recorder.finish(endPts: start + CMTime(value: CMTimeValue(frames), timescale: CMTimeScale(fps))) { result in
            Out.emit(result)
            done.signal()
        }
        done.wait()
        exit(0)
    } catch {
        fail("selftest_failed", error.localizedDescription)
    }
}

@main
struct PvCapture {
    static func main() {
        let command = CommandLine.arguments.dropFirst().first ?? ""
        switch command {
        case "permission":
            Out.emit(["type": "permission", "granted": CGPreflightScreenCaptureAccess()])
        case "request-permission":
            let granted = CGPreflightScreenCaptureAccess() || CGRequestScreenCaptureAccess()
            Out.emit(["type": "permission", "granted": granted])
        case "list-windows":
            Task { await listWindows() }
            dispatchMain()
        case "capture":
            runCapture()
        case "selftest-writer":
            selftestWriter()
        default:
            fail("bad_arguments", "Usage: pv-capture permission|request-permission|list-windows|capture|selftest-writer")
        }
    }
}
