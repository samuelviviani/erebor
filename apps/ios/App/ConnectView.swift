import AVFoundation
import SwiftUI
import UserNotifications
import VisionKit

/// Pair a computer: point the camera at the code it shows, or type it.
struct ConnectView: View {
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var code = ""
    @State private var searching = false
    @State private var problem: String?
    @State private var camera = false
    /// Codes read by the camera that no computer answered to: not tried twice.
    @State private var tried: Set<String> = []
    @FocusState private var typing: Bool

    var body: some View {
        ZStack(alignment: .bottom) {
            Group {
                if camera {
                    Scanner(paused: searching || typing) { found in
                        guard !searching, !typing, tried.insert(found).inserted else { return }
                        code = dashed(found)
                        connect()
                    }
                } else {
                    Color(hex: 0x26303d)
                }
            }
            .ignoresSafeArea()
            Viewfinder(found: searching)
                .stroke(Color(hex: 0x5b86ff), style: .init(lineWidth: 7, lineCap: .round, lineJoin: .round))
                .frame(width: 320, height: 150)
                .frame(maxHeight: .infinity, alignment: .top)
                .padding(.top, 130)
                .opacity(camera && !typing ? 1 : 0)
                .animation(.bouncy, value: searching)
                .accessibilityHidden(true)
            card
        }
        .overlay(alignment: .topLeading) {
            Button("Close", systemImage: "xmark") { dismiss() }
                .labelStyle(.iconOnly).font(.system(size: 16, weight: .bold))
                .foregroundStyle(Color.fg).frame(width: 44, height: 44)
                .glassEffect(.regular.interactive(), in: .circle)
                .padding(.leading, 20).padding(.top, 4)
        }
        .preferredColorScheme(.dark)
        .sensoryFeedback(.success, trigger: searching) { _, now in now }
        .task {
            guard DataScannerViewController.isSupported else { return }
            camera = await AVCaptureDevice.requestAccess(for: .video) && DataScannerViewController.isAvailable
        }
    }

    private var card: some View {
        let ready = clean(code).count == 12
        return VStack(alignment: .leading, spacing: 0) {
            Text(camera ? "Point at the computer" : "Connect a computer")
                .font(size(34, .bold)).tracking(-1.1).lineLimit(1).minimumScaleFactor(0.7)
                .accessibilityAddTraits(.isHeader)
            Text("On the computer open Erebor, press Add computer and then Show my code.")
                .font(size(17)).foregroundStyle(Color.soft).padding(.top, 10)
                .fixedSize(horizontal: false, vertical: true)
            Text(camera ? "Or type the code" : "Type the code").font(size(16, .semibold)).padding(.top, 24)
            TextField(text: $code, prompt: Text(verbatim: "XXXX-XXXX-XXXX").foregroundStyle(Color(hex: 0x5a6675))) {
                Text("Pairing code")
            }
            .font(.system(size: 26, weight: .semibold, design: .monospaced)).tracking(1)
            .multilineTextAlignment(.center)
            .textInputAutocapitalization(.characters).autocorrectionDisabled()
            .keyboardType(.asciiCapable).submitLabel(.go)
            .focused($typing)
            .onSubmit { if ready { connect() } }
            .disabled(searching)
            .frame(height: 66)
            .background(Color.ground, in: .rect(cornerRadius: 22, style: .continuous))
            .overlay {
                RoundedRectangle(cornerRadius: 22, style: .continuous)
                    .strokeBorder(problem == nil ? Color(hex: 0x465365) : .bad)
            }
            .padding(.top, 10)
            .onChange(of: code) { old, new in
                if !searching { problem = nil }
                let tidy = dashed(clean(new))
                // Deleting a dash deletes the letter before it too, or it would come back.
                code = tidy == old && new.count < old.count ? dashed(String(clean(new).dropLast())) : tidy
            }
            if let problem {
                Text(problem).font(size(15)).foregroundStyle(Color.bad).padding(.top, 10).padding(.horizontal, 6)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Button(action: connect) {
                HStack(spacing: 10) {
                    if searching { ProgressView().tint(.white) }
                    Text(searching ? "Looking for the computer…" : "Connect")
                }
                .modifier(MainButton(enabled: ready))
            }
            .buttonStyle(.plain).disabled(!ready || searching)
            .padding(.top, 12)
        }
        .foregroundStyle(Color.fg)
        .padding(EdgeInsets(top: 28, leading: 18, bottom: 18, trailing: 18))
        .background(Color.card, in: .rect(cornerRadius: 44, style: .continuous))
        .overlay { RoundedRectangle(cornerRadius: 44, style: .continuous).strokeBorder(Color(hex: 0xa0beeb).opacity(0.19)) }
        .padding(.horizontal, 8)
        .animation(.smooth(duration: 0.25), value: problem)
    }

    private func connect() {
        guard !searching else { return }
        typing = false
        searching = true
        problem = nil
        Task {
            do {
                try await store.pair(clean(code))
                dismiss()
                // Now there is something to be told about.
                _ = try? await UNUserNotificationCenter.current().requestAuthorization(
                    options: [.alert, .sound])
            } catch {
                problem = error.localizedDescription
            }
            searching = false
        }
    }
}

private func clean(_ s: String) -> String {
    String(s.uppercased().filter { $0.isASCII && ($0.isLetter || $0.isNumber) }.prefix(12))
}

private func dashed(_ s: String) -> String {
    stride(from: 0, to: s.count, by: 4)
        .map { String(s.dropFirst($0).prefix(4)) }
        .joined(separator: "-")
}

/// The code in something the camera read, if it is one: 12 symbols, some of them digits.
private func pairingCode(in text: String) -> String? {
    for line in text.split(whereSeparator: \.isNewline) {
        let raw = line.filter { !$0.isWhitespace && $0 != "-" && $0 != "–" }
        guard raw.count == 12, raw.contains(where: \.isNumber),
            raw.allSatisfy({ $0.isASCII && ($0.isNumber || $0.isUppercase) && $0 != "U" })
        else { continue }
        return String(raw)
    }
    return nil
}

private struct Scanner: UIViewControllerRepresentable {
    let paused: Bool
    let found: (String) -> Void

    func makeCoordinator() -> Delegate { Delegate() }

    func makeUIViewController(context: Context) -> DataScannerViewController {
        let c = DataScannerViewController(
            recognizedDataTypes: [.text(), .barcode(symbologies: [.qr])], qualityLevel: .accurate,
            recognizesMultipleItems: true, isGuidanceEnabled: false, isHighlightingEnabled: false)
        c.delegate = context.coordinator
        return c
    }

    func updateUIViewController(_ c: DataScannerViewController, context: Context) {
        context.coordinator.found = found
        if paused { c.stopScanning() } else { try? c.startScanning() }
    }

    static func dismantleUIViewController(_ c: DataScannerViewController, coordinator: Delegate) {
        c.stopScanning()
    }

    final class Delegate: DataScannerViewControllerDelegate {
        var found: (String) -> Void = { _ in }

        func dataScanner(
            _ scanner: DataScannerViewController, didAdd added: [RecognizedItem], allItems: [RecognizedItem]
        ) { read(added) }
        func dataScanner(
            _ scanner: DataScannerViewController, didUpdate updated: [RecognizedItem],
            allItems: [RecognizedItem]
        ) { read(updated) }

        private func read(_ items: [RecognizedItem]) {
            for item in items {
                let text: String? =
                    switch item {
                    case .text(let t): t.transcript
                    case .barcode(let b): b.payloadStringValue
                    @unknown default: nil
                    }
                if let code = text.flatMap(pairingCode) { return found(code) }
            }
        }
    }
}

/// Four corners; they close in when a code is read.
private struct Viewfinder: Shape {
    var inset: CGFloat
    init(found: Bool) { inset = found ? 14 : 0 }
    var animatableData: CGFloat {
        get { inset }
        set { inset = newValue }
    }

    func path(in rect: CGRect) -> Path {
        let r = rect.insetBy(dx: inset, dy: inset)
        let (arm, bend) = (CGFloat(40), CGFloat(20))
        var p = Path()
        for (x, y, dx, dy) in [
            (r.minX, r.minY, 1.0, 1.0), (r.maxX, r.minY, -1, 1), (r.maxX, r.maxY, -1, -1), (r.minX, r.maxY, 1, -1),
        ] {
            p.move(to: CGPoint(x: x, y: y + arm * dy))
            p.addLine(to: CGPoint(x: x, y: y + bend * dy))
            p.addQuadCurve(to: CGPoint(x: x + bend * dx, y: y), control: CGPoint(x: x, y: y))
            p.addLine(to: CGPoint(x: x + arm * dx, y: y))
        }
        return p
    }
}
