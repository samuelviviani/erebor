import SwiftUI

/// Colours of the desktop app's dark theme (`apps/desktop/src/index.css`).
extension Color {
    init(hex: UInt32) {
        self.init(
            .sRGB, red: Double(hex >> 16 & 0xff) / 255, green: Double(hex >> 8 & 0xff) / 255,
            blue: Double(hex & 0xff) / 255)
    }

    static let ground = Color(hex: 0x0d1015)
    static let card = Color(hex: 0x141920)
    static let track = Color(hex: 0x1e252f)
    static let raised = Color(hex: 0x36414f)
    static let hairline = Color(hex: 0xa0beeb).opacity(0.1)
    static let fg = Color(hex: 0xeef2f7)
    static let dim = Color(hex: 0x9ba7b6)
    static let soft = Color(hex: 0xa8b3c1)
    static let ink = Color(hex: 0x1b1920)
    static let blue = Color(hex: 0x3d6df2)
    static let sky = Color(hex: 0x8ab0ff)
    static let bad = Color(hex: 0xff8276)
    static let warm = Color(hex: 0xff9f5c)
}

enum Coin {
    static func name(_ id: String?) -> String {
        switch id {
        case "PRL": "Pearl"
        case "XMR": "Monero"
        case "CFX": "Conflux"
        case "QUANTUS": "Quantus"
        case "BTC": "Bitcoin"
        default: id ?? ""
        }
    }

    static func color(_ id: String?) -> Color {
        switch id {
        case "PRL": Color(hex: 0xcdc8e4)
        case "XMR": Color(hex: 0xff9452)
        case "CFX": Color(hex: 0x66c6d8)
        case "QUANTUS": Color(hex: 0xf0a3a8)
        default: Color(hex: 0x8c99a9)
        }
    }

    /// What is still to come: the same colour, sunk into the track.
    static func ahead(_ id: String?) -> Color { color(id).mix(with: .track, by: 0.62) }
}

struct CoinIcon: View {
    let id: String?
    var size: CGFloat = 28

    var body: some View {
        Group {
            if let id, ["PRL", "XMR", "CFX", "QUANTUS", "BTC"].contains(id) {
                Image(id).resizable().scaledToFit()
            } else {
                Circle().fill(Color.raised)
                    .overlay(
                        Text(String((id ?? "?").prefix(1)))
                            .font(.system(size: size * 0.5, weight: .bold)).foregroundStyle(Color.fg))
            }
        }
        .frame(width: size, height: size)
        .clipShape(.circle)
        .accessibilityHidden(true)
    }
}

extension Path {
    /// An SVG path made of absolute M, L, H, V, C, Q and Z (all the brand's shapes need).
    init(svg: String) {
        self.init()
        var command: Character = "M"
        var numbers: [CGFloat] = []
        var at = CGPoint.zero
        func point(_ i: Int) -> CGPoint { CGPoint(x: numbers[i], y: numbers[i + 1]) }
        let scanner = Scanner(string: svg)
        scanner.charactersToBeSkipped = CharacterSet(charactersIn: " ,\n")
        while !scanner.isAtEnd {
            if let letter = scanner.scanCharacters(from: .letters)?.last {
                command = letter
                if command == "Z" { closeSubpath() }
                continue
            }
            guard let n = scanner.scanDouble() else { break }
            numbers.append(n)
            let need = switch command {
            case "C": 6
            case "Q": 4
            case "H", "V": 1
            default: 2
            }
            guard numbers.count == need else { continue }
            switch command {
            case "M":
                at = point(0)
                move(to: at)
                command = "L"
            case "H":
                at.x = numbers[0]
                addLine(to: at)
            case "V":
                at.y = numbers[0]
                addLine(to: at)
            case "Q":
                at = point(2)
                addQuadCurve(to: at, control: point(0))
            case "C":
                at = point(4)
                addCurve(to: at, control1: point(0), control2: point(2))
            default:
                at = point(0)
                addLine(to: at)
            }
            numbers = []
        }
    }
}

/// Erebor's mark: the shapes of `brand/logo.py`, its gaps cut out so it sits on anything.
struct Logo: View {
    private static let mountain = Path(svg: "M50 806 L312 451 L420 590 L560 414 L830 806Z")
    private static let crack = Path(svg: "M568 406 L508 546 L592 622 L532 756")
    private static let sparks = Path(svg: "M742 358 L800 304 M776 458 L854 442")
    private static let handle = Path(svg: "M0 -10 V560")
    private static let head = Path(
        svg: "M-330 150 Q-190 -62 0 -62 Q190 -62 330 150 Q170 48 0 48 Q-170 48 -330 150Z")
    private static let collar = Path(
        roundedRect: CGRect(x: -58, y: -86, width: 116, height: 152), cornerRadius: 26)

    var body: some View {
        Canvas { canvas, size in
            canvas.scaleBy(x: size.width / 880, y: size.height / 880)
            canvas.translateBy(x: 0, y: 36)
            let fg = GraphicsContext.Shading.foreground
            func line(_ width: CGFloat) -> StrokeStyle {
                StrokeStyle(lineWidth: width, lineCap: .round, lineJoin: .round)
            }
            func pick(_ c: inout GraphicsContext) {
                c.translateBy(x: 468, y: 138)
                c.rotate(by: .degrees(52))
                c.scaleBy(x: 0.92, y: 0.92)
            }
            canvas.drawLayer { c in
                c.fill(Self.mountain, with: fg)
                c.stroke(Self.mountain, with: fg, style: line(56))
                c.blendMode = .destinationOut
                c.stroke(Self.crack, with: .color(.black), style: line(36))
                pick(&c)
                c.fill(Self.head, with: .color(.black))
                c.stroke(Self.head, with: .color(.black), style: line(44))
            }
            canvas.stroke(Self.sparks, with: fg, style: line(38))
            pick(&canvas)
            canvas.drawLayer { c in
                c.stroke(Self.handle, with: fg, style: line(66))
                c.blendMode = .destinationOut
                c.fill(Self.head, with: .color(.black))
                c.stroke(Self.head, with: .color(.black), style: line(44))
            }
            canvas.drawLayer { c in
                c.fill(Self.head, with: fg)
                c.stroke(Self.head, with: fg, style: line(18))
                c.blendMode = .destinationOut
                c.fill(Self.collar, with: .color(.black))
                c.stroke(Self.collar, with: .color(.black), style: line(20))
            }
            canvas.fill(Self.collar, with: fg)
        }
        .aspectRatio(1, contentMode: .fit)
        .accessibilityLabel("Erebor")
    }
}
