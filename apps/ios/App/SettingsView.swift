import SwiftUI

/// What is set once: its name, its hours, its limits. Where it is paid stays on the computer.
struct SettingsView: View {
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    let id: String
    let removed: () -> Void
    @State private var name = ""
    @State private var price: Double?
    /// The price as it was read.
    @State private var before: Double?
    @State private var removing = false

    var body: some View {
        if let day = store.day(id) {
            NavigationStack {
                Form {
                    Group {
                        Section {
                            TextField("Name", text: $name).onSubmit(rename).submitLabel(.done)
                                .disabled(!day.reachable)
                        }
                        if let config = day.config {
                            Group {
                                hours(config)
                                limits(day, config)
                            }
                            .disabled(!day.reachable)
                        }
                        Section {
                            if let version = day.row.version { LabeledContent("Erebor", value: version) }
                            if !day.row.hardware.isEmpty {
                                LabeledContent("Hardware") {
                                    Text(day.row.hardware.replacingOccurrences(of: " · ", with: "\n"))
                                        .multilineTextAlignment(.trailing)
                                }
                            }
                        }
                        Section {
                            Button("Remove from this iPhone", role: .destructive) { removing = true }
                                .confirmationDialog(
                                    "Remove \(day.row.name)?", isPresented: $removing, titleVisibility: .visible
                                ) {
                                    Button("Remove", role: .destructive) {
                                        dismiss()
                                        Task {
                                            await store.remove(id)
                                            removed()
                                        }
                                    }
                                } message: {
                                    Text("It stops trusting this iPhone. Its mining goes on.")
                                }
                        }
                    }
                    .listRowBackground(Color.card)
                }
                .scrollContentBackground(.hidden)
                .background(Color.ground)
                .navigationTitle(day.row.name)
                .toolbarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Done", systemImage: "checkmark") { finish() }.tint(.blue)
                    }
                }
            }
            .tint(Color.sky)
            .onAppear { name = day.row.name }
            // The settings may still be on their way: an empty price must not overwrite theirs.
            .onChange(of: day.config == nil, initial: true) {
                price = day.config?.energy.pricePerKwh
                before = price
            }
        }
    }

    private func finish() {
        rename()
        savePrice()
        dismiss()
    }

    private func rename() {
        let new = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !new.isEmpty, new != store.day(id)?.row.name else { return }
        Task { await store.rename(id, new) }
    }

    private func savePrice() {
        guard price != before, (price ?? 0) >= 0 else { return }
        store.edit(id) { $0.energy.pricePerKwh = price }
    }

    private func hours(_ config: Config) -> some View {
        Section {
            Toggle("Only at certain hours", isOn: Binding {
                config.schedule.enabled
            } set: { on in
                store.edit(id) { $0.schedule.enabled = on }
            })
            .tint(.blue)
            if config.schedule.enabled {
                DatePicker("From", selection: time(config, \.startMinute), displayedComponents: .hourAndMinute)
                DatePicker("To", selection: time(config, \.endMinute), displayedComponents: .hourAndMinute)
                week(config)
            }
        } header: {
            Text("Hours")
        }
    }

    private func time(_ config: Config, _ key: WritableKeyPath<Config.Schedule, Int>) -> Binding<Date> {
        Binding {
            Calendar.current.startOfDay(for: .now).addingTimeInterval(Double(config.schedule[keyPath: key]) * 60)
        } set: { date in
            store.edit(id) { $0.schedule[keyPath: key] = Int(minuteOf(date)) }
        }
    }

    private func week(_ config: Config) -> some View {
        // Monday first, as the engine counts them; Calendar starts from Sunday.
        let letters = Calendar.current.veryShortStandaloneWeekdaySymbols
        let names = Calendar.current.standaloneWeekdaySymbols
        return HStack(spacing: 0) {
            ForEach(0..<7, id: \.self) { d in
                let on = config.schedule.days.indices.contains(d) && config.schedule.days[d]
                Button {
                    store.edit(id) { if $0.schedule.days.indices.contains(d) { $0.schedule.days[d].toggle() } }
                } label: {
                    Text(letters[(d + 1) % 7]).font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(on ? .white : Color.dim)
                        .frame(width: 36, height: 36)
                        .background(on ? Color.blue : .raised, in: .circle)
                        .frame(maxWidth: .infinity, minHeight: 44).contentShape(.rect)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(names[(d + 1) % 7])
                .accessibilityAddTraits(on ? .isSelected : [])
            }
        }
    }

    private func limits(_ day: Day, _ config: Config) -> some View {
        Section {
            Stepper(value: Binding {
                config.safety.maxTempC
            } set: { t in
                store.edit(id) { $0.safety.maxTempC = t }
            }, in: 60...100, step: 1) {
                LabeledContent("Maximum temperature", value: "\(Int(config.safety.maxTempC))°")
            }
            if config.energy.dynamic?.enabled != true {
                LabeledContent("Electricity") {
                    HStack(spacing: 4) {
                        TextField("Price", value: $price, format: .number.precision(.fractionLength(0...4)))
                            .keyboardType(.decimalPad).multilineTextAlignment(.trailing)
                        Text(verbatim: "\(symbol(day.currency))/kWh").foregroundStyle(Color.dim)
                    }
                }
            }
        } header: {
            Text("Limits and costs")
        } footer: {
            if !config.energy.bands.isEmpty {
                Text("Prices by time of day are set on the computer; this one counts outside them.")
            }
        }
    }
}

/// What happened, newest first.
struct NoticesView: View {
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    /// Read marks as they were on opening: the dots stay while the list is open.
    @State private var seen = Double.infinity

    var body: some View {
        NavigationStack {
            Group {
                if store.events.isEmpty {
                    ContentUnavailableView("Nothing to report", systemImage: "bell")
                } else {
                    List(store.events) { event in
                        HStack(alignment: .top, spacing: 12) {
                            Image(systemName: icon(event.level)).font(.system(size: 18))
                                .foregroundStyle(tint(event.level)).frame(width: 24)
                            VStack(alignment: .leading, spacing: 2) {
                                HStack {
                                    Text(event.deviceName ?? "Erebor").font(size(16, .semibold)).lineLimit(1)
                                    Spacer()
                                    Text(Date(timeIntervalSince1970: event.ts), format: .relative(presentation: .named))
                                        .font(size(13)).foregroundStyle(Color.dim)
                                }
                                Text(event.text ?? "").font(size(15)).foregroundStyle(Color.soft)
                            }
                            Circle().fill(Color.blue).frame(width: 8, height: 8).padding(.top, 6)
                                .opacity(event.level != "info" && event.ts > seen ? 1 : 0)
                        }
                        .listRowBackground(Color.card)
                        .accessibilityElement(children: .combine)
                    }
                    .scrollContentBackground(.hidden)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Color.ground)
            .navigationTitle("Notifications")
            .toolbarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done", systemImage: "checkmark") { dismiss() }.tint(.blue)
                }
            }
        }
        .onAppear {
            seen = store.seen
            store.seen = store.events.first?.ts ?? store.seen
        }
    }

    private func icon(_ level: String) -> String {
        switch level {
        case "error": "exclamationmark.circle.fill"
        case "warning": "exclamationmark.triangle.fill"
        default: "info.circle"
        }
    }

    private func tint(_ level: String) -> Color {
        switch level {
        case "error": .bad
        case "warning": .warm
        default: .dim
        }
    }
}
