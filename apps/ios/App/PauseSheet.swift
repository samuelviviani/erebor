import SwiftUI

/// For how long: the day shows where it starts again.
struct PauseSheet: View {
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    let day: Day
    @State private var picked = 2
    @State private var height: CGFloat = 430

    private struct Choice {
        let number: String
        let unit: String
        let until: (Date) -> Date
    }

    private let choices: [Choice] = [
        Choice(number: "30", unit: String(localized: "minutes")) { $0.addingTimeInterval(1800) },
        Choice(number: "1", unit: String(localized: "hour")) { $0.addingTimeInterval(3600) },
        Choice(number: "2", unit: String(localized: "hours")) { $0.addingTimeInterval(7200) },
        Choice(number: "4", unit: String(localized: "hours")) { $0.addingTimeInterval(14_400) },
        // Tomorrow at 8, within the 24 hours a computer can be paused for.
        Choice(number: String(localized: "Until tomorrow"), unit: "") { now in
            let eight = Calendar.current.startOfDay(for: now).addingTimeInterval((24 + 8) * 3600)
            return min(eight, now.addingTimeInterval(86_400))
        },
    ]

    var body: some View {
        let until = choices[picked].until(store.now)
        VStack(spacing: 0) {
            HStack {
                Text("Pause").font(.system(size: 30, weight: .bold)).tracking(-0.8)
                    .accessibilityAddTraits(.isHeader)
                Spacer()
                Button("Close", systemImage: "xmark") { dismiss() }
                    .labelStyle(.iconOnly).font(.system(size: 16, weight: .bold))
                    .foregroundStyle(Color.fg)
                    .frame(width: 44, height: 44)
                    .background(Color(hex: 0x2c3541), in: .circle)
            }
            .padding(.horizontal, 6)
            preview(until).padding(.top, 34)
            HStack(spacing: 8) { ForEach(0..<4) { tile($0) } }.padding(.top, 18)
            tile(4).padding(.top, 8)
            Button {
                let id = day.id
                dismiss()
                Task { await store.pause(id, until: until) }
            } label: {
                Text("Paused until \(spoken(until))").modifier(MainButton())
            }
            .buttonStyle(.plain)
            .padding(.top, 14)
        }
        .foregroundStyle(Color.fg)
        .padding(EdgeInsets(top: 24, leading: 18, bottom: 4, trailing: 18))
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
        .presentationDetents([.height(height)])
        .presentationBackground(Color(hex: 0x1a2029))
        .sensoryFeedback(.selection, trigger: picked)
    }

    private func spoken(_ date: Date) -> String {
        let time = date.formatted(date: .omitted, time: .shortened)
        return Calendar.current.isDate(date, inSameDayAs: store.now)
            ? time : String(localized: "tomorrow at \(time)")
    }

    private func preview(_ until: Date) -> some View {
        GeometryReader { box in
            let width = box.size.width
            let at = minuteOf(store.now) / dayMinutes * width
            let same = Calendar.current.isDate(until, inSameDayAs: store.now)
            let back = same ? minuteOf(until) / dayMinutes * width : width
            ZStack(alignment: .topLeading) {
                Color.ground
                Coin.ahead(day.coin).frame(width: max(0, width - back)).offset(x: back)
                ForEach(Array(day.past.enumerated()), id: \.offset) { _, b in
                    Coin.color(b.coin).frame(width: (b.end - b.start) / dayMinutes * width)
                        .offset(x: b.start / dayMinutes * width)
                }
                label(.fg)
                label(.ink).mask { MinedMask(day: day, width: width) }.accessibilityHidden(true)
            }
            .clipShape(.rect(cornerRadius: 18, style: .continuous))
            Rectangle().fill(Color.blue).frame(width: 2, height: 70).offset(x: at - 1, y: -8)
            NowPill(now: store.now).scaleEffect(0.93)
                .position(x: min(width - 26, max(26, at)), y: -14)
        }
        .frame(height: 62)
        .animation(.smooth(duration: 0.35), value: picked)
    }

    private func label(_ color: Color) -> some View {
        HStack(spacing: 10) {
            CoinIcon(id: day.coin, size: 34)
            Text(day.row.name).font(.system(size: 18, weight: .bold)).foregroundStyle(color).lineLimit(1)
        }
        .padding(.leading, 12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .frame(height: 62)
    }

    private func tile(_ i: Int) -> some View {
        let (c, on) = (choices[i], picked == i)
        return Button {
            picked = i
        } label: {
            VStack(spacing: 0) {
                Text(c.number).font(.system(size: i == 4 ? 18 : 30, weight: .bold)).tracking(-0.5)
                if !c.unit.isEmpty {
                    Text(c.unit).font(.system(size: 14)).foregroundStyle(Color(hex: 0xb4bfcd))
                }
            }
            .frame(maxWidth: .infinity).frame(height: i == 4 ? 56 : 84)
            .background(Color(hex: on ? 0x2b3a5e : 0x28303b), in: .rect(cornerRadius: 22, style: .continuous))
            .overlay {
                RoundedRectangle(cornerRadius: 22, style: .continuous)
                    .strokeBorder(on ? Color.sky : .clear, lineWidth: 2)
            }
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}
