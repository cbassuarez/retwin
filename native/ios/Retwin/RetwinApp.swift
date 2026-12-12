import SwiftUI
import RealityKit
import UniformTypeIdentifiers

@main
struct RetwinApp: App {
    var body: some SwiftUI.Scene {
        WindowGroup { FieldScreen() }
    }
}

private struct CameraSurface: UIViewRepresentable {
    let view: ARView
    func makeUIView(context: Context) -> ARView { view }
    func updateUIView(_ uiView: ARView, context: Context) {}
}

private struct ShareReport: UIViewControllerRepresentable {
    let file: ReportFile
    func makeUIViewController(context: Context) -> UIActivityViewController {
        UIActivityViewController(activityItems: [file.url], applicationActivities: nil)
    }
    func updateUIViewController(_ uiViewController: UIActivityViewController, context: Context) {}
}

private struct FieldScreen: View {
    private enum Replacement {
        case plan(URL, UUID)
        case position(UUID)
    }

    @State private var replacement: Replacement?
    @StateObject private var tracker = FieldTracker()
    @Environment(\.scenePhase) private var phase
    @State private var importing = false
    @State private var step: Float = 0.01
    @State private var miss = ""

    var body: some View {
        Group {
            if let view = tracker.view {
                GeometryReader { geometry in
                    if geometry.size.width > geometry.size.height {
                        HStack(spacing: 0) {
                            camera(view)
                            controls.frame(width: min(360, geometry.size.width * 0.48))
                        }
                    } else {
                        VStack(spacing: 0) {
                            camera(view)
                            controls.frame(maxHeight: geometry.size.height * (tracker.proposed == nil ? 0.36 : 0.45))
                        }
                    }
                }
                .background(Color.black)
                .preferredColorScheme(.dark)
            } else {
                landing
                    .background(Color.white.ignoresSafeArea())
                    .preferredColorScheme(.light)
            }
        }
        .tint(.blue)
        .sheet(item: $tracker.reportFile) { ShareReport(file: $0) }
        .onChange(of: tracker.selection) { _, _ in miss = "" }
        .fileImporter(isPresented: $importing, allowedContentTypes: [.json]) { result in
            switch result {
            case .success(let file):
                if let record = tracker.record { replacement = .plan(file, record.id) }
                else { Task { await tracker.open(file) } }
            case .failure(let error): tracker.error = error.localizedDescription
            }
        }
        .confirmationDialog("Replace the last report?", isPresented: Binding(
            get: { replacement != nil }, set: { if !$0 { replacement = nil } }
        ), titleVisibility: .visible, presenting: replacement) { action in
            Button("Replace report", role: .destructive) {
                switch action {
                case .plan(let url, let id): Task { await tracker.open(url, replacing: id) }
                case .position(let id): tracker.approve(replacing: id)
                }
            }
            Button("Keep report", role: .cancel) {}
        } message: { _ in
            Text("This removes the last report and its measurements from this app. To save a copy first, keep the report and choose Share last report.")
        }
        .alert("Retwin Field", isPresented: Binding(get: { tracker.error != nil }, set: { if !$0 { tracker.error = nil } })) {
            Button("OK") { tracker.error = nil }
        } message: { Text(tracker.error ?? "") }
        .onChange(of: phase) { _, next in
            if next != .active && tracker.view != nil { tracker.stop() }
        }
        .onDisappear { if tracker.view != nil { tracker.stop() } }
    }

    private var returnMark: some View {
        Canvas { context, size in
            let scale = min(size.width, size.height) / 70.5
            context.scaleBy(x: scale, y: scale)
            var mark = Path()
            mark.addLines([CGPoint(x: 0, y: 64), CGPoint(x: 0, y: 18), CGPoint(x: 18, y: 0),
                           CGPoint(x: 64, y: 0), CGPoint(x: 50, y: 14), CGPoint(x: 14, y: 14),
                           CGPoint(x: 14, y: 50)])
            mark.closeSubpath()
            mark.addLines([CGPoint(x: 24, y: 64), CGPoint(x: 24, y: 24), CGPoint(x: 64, y: 24),
                           CGPoint(x: 50, y: 38), CGPoint(x: 38, y: 38), CGPoint(x: 38, y: 50)])
            mark.closeSubpath()
            let second = mark.offsetBy(dx: 6.5, dy: 6.5)
            // Match the sRGB overprint on both platforms regardless of the native blending space.
            context.fill(mark, with: .color(Color(red: 0, green: 89/255, blue: 189/255)))
            context.fill(second, with: .color(Color(red: 190/255, green: 242/255, blue: 26/255)))
            context.clip(to: mark)
            context.fill(second, with: .color(Color(red: 0, green: 84/255, blue: 19/255)))
        }
        .frame(width: 44, height: 44)
        .accessibilityElement()
        .accessibilityLabel("Retwin Field")
        .accessibilityAddTraits(.isHeader)
    }

    private var landing: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                returnMark
                Text("Free AR preview").font(.headline).foregroundStyle(.secondary)
                Divider()
                if let plan = tracker.plan {
                    Text(plan.name).font(.largeTitle.bold())
                    Text(String(format: "%d lines   ·   %.2f × %.2f m", plan.lineCount, plan.size.x, plan.size.y))
                        .monospacedDigit()
                    Text(tracker.status)
                    reportControls
                    if tracker.supported {
                        Button("Start camera") { Task { await tracker.start() } }
                            .buttonStyle(.borderedProminent).controlSize(.large)
                            .disabled(tracker.opening || tracker.importFailed || tracker.exporting)
                        Text(tracker.depth ? "Scene depth is available." : "Camera and motion tracking are available.")
                    }
                } else {
                    Text("Place a plan at full scale").font(.largeTitle.bold())
                    Text("Send a plan from Retwin. Transfer the .plan.retwin.json file to this device and open it here.")
                }
                Button(tracker.plan == nil ? "Open plan" : "Choose another plan") { importing = true }
                    .buttonStyle(.bordered).controlSize(.large).disabled(tracker.opening || tracker.exporting)
                if tracker.opening { ProgressView("Reading plan") }
                if !tracker.supported {
                    Text("Review the dimensions here. Live placement needs an iPhone or iPad with AR world tracking.")
                }
                Divider()
                Text("Set the center of the layout on your floor. Set a second point toward the right edge of the plan. No printing required. For a measured setup, use two marks and a tape measure. You can also match shared walls.")
                Text("Blue bands show the planned tape width and side at 1:1. The white stripe follows the reference edge or center. Verify dimensions and position independently before taping.")
                    .foregroundStyle(.secondary)
                Text("Camera frames stay on this device. Sharing a report includes your plan, notes, placement and ungraded measurements. Save a copy before opening another plan or leaving the app.")
                    .font(.footnote).foregroundStyle(.secondary)
            }
            .frame(maxWidth: 540, alignment: .leading)
            .padding(24)
        }
    }

    private func camera(_ view: ARView) -> some View {
        CameraSurface(view: view)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .onTapGesture(coordinateSpace: .local) { tracker.pick($0) }
            .overlay {
                if !tracker.requiresRescan && tracker.proposed == nil {
                    ZStack {
                        Circle().stroke(lineWidth: tracker.canSetPoint ? 3 : 1.5)
                        Image(systemName: "plus").font(.title3)
                    }
                    .frame(width: 36, height: 36)
                    .foregroundStyle(tracker.canSetPoint ? Color.cyan : .white)
                    .shadow(color: .black, radius: 2)
                    .overlay {
                        if let span = tracker.span {
                            Text(spanLabel(span)).font(.subheadline.monospacedDigit())
                                .fixedSize().foregroundStyle(.white)
                                .padding(.horizontal, 10).padding(.vertical, 5)
                                .background(.black.opacity(0.72), in: Capsule()).offset(y: 46)
                        }
                    }
                    .allowsHitTesting(false).accessibilityHidden(true)
                }
            }
            .overlay(alignment: .topLeading) {
                HStack {
                    Text(tracker.requiresRescan ? "Guidance stopped · Do not tape" :
                            tracker.approved ? "Ungraded · Check each mark" : "Unverified preview · Do not tape")
                        .font(.subheadline.bold())
                    Spacer()
                    Button("Stop") { tracker.stop() }.frame(minHeight: 44)
                }
                .padding(.horizontal).background(.black.opacity(0.78)).tint(.white)
            }
            .clipped()
    }

    private func spanLabel(_ span: Float) -> String {
        guard tracker.measured != nil else { return String(format: "%.2f m", span) }
        let label = tracker.captures.count < 2 ? "A–B" : "\(tracker.nextMark) gap"
        return String(format: "%@  %.0f mm", label, span * 1000)
    }

    private var markAction: String {
        if tracker.measured == nil { return tracker.hasCenter ? "Set direction" : "Set center" }
        return (tracker.captures.count < 2 ? "Set " : "Recheck ") + tracker.nextMark
    }

    private var controls: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 10) {
                Text(tracker.status).font(.headline)
                if !tracker.matchNote.isEmpty { Text(tracker.matchNote).font(.subheadline) }
                if let point = tracker.selection {
                    Text("\(point.label) · Point \(point.index + 1)").font(.subheadline.bold())
                    HStack {
                        TextField("Miss in mm", text: $miss)
                            .textFieldStyle(.roundedBorder).keyboardType(.decimalPad)
                        Button("Record") { tracker.recordMiss(miss, at: point) }
                            .buttonStyle(.borderedProminent).disabled(miss.isEmpty)
                        Button("Cancel") { tracker.clearPoint() }
                    }
                }
                if !tracker.requiresRescan && tracker.proposed == nil && tracker.separateRoom {
                    if let marks = tracker.measured, let plan = tracker.plan {
                        Text("Step \(tracker.captures.count + 1) of 4   ·   A → B → A → B")
                            .font(.subheadline.bold().monospacedDigit())
                        Text(marks.setup + " " + marks.extent(center: plan.center, size: plan.size))
                            .font(.subheadline).foregroundStyle(.secondary)
                    } else {
                        Text(tracker.hasCenter
                             ? "2 of 2   ·   Aim toward the plan’s right edge. A 2 m span or longer gives a steadier heading."
                             : "1 of 2   ·   Place the middle of your layout under the crosshair.")
                            .font(.subheadline).foregroundStyle(.secondary)
                    }
                    HStack {
                        Button(markAction) { tracker.setPoint() }
                            .buttonStyle(.borderedProminent).disabled(!tracker.canSetPoint)
                        if tracker.hasCenter {
                            Button(tracker.measured == nil ? "Redo center" : "Restart marks") { tracker.restartCenter() }.buttonStyle(.bordered)
                        } else {
                            Button("Rescan") { tracker.rescan() }.buttonStyle(.bordered)
                        }
                    }
                } else {
                    if tracker.proposed != nil && !tracker.approved {
                        Toggle("I checked the floor, scale and direction against independent marks.", isOn: $tracker.independentlyChecked)
                            .disabled(!tracker.guidesReady)
                    }
                    HStack {
                        if tracker.proposed != nil && !tracker.approved {
                            Button("Confirm position") {
                                if let record = tracker.record { replacement = .position(record.id) }
                                else { tracker.approve() }
                            }
                                .buttonStyle(.borderedProminent)
                                .disabled(!tracker.guidesReady || !tracker.independentlyChecked || tracker.exporting)
                        }
                        Button("Rescan") { tracker.rescan() }.buttonStyle(.bordered)
                    }
                    if tracker.proposed != nil && !tracker.approved { adjustments }
                }
                if !tracker.requiresRescan && !tracker.approved {
                    HStack(spacing: 20) {
                        if tracker.proposed == nil && tracker.separateRoom && tracker.plan?.measuredMarks != nil {
                            Button(tracker.measured == nil ? "Use two marks" : "Quick center") { tracker.toggleMarks() }
                        }
                        Button(tracker.separateRoom ? "Match shared walls" : "Place in a different room") {
                            tracker.changeRoomMode()
                        }
                    }.frame(minHeight: 44).font(.subheadline)
                }
                reportControls
                Text(tracker.diagnostics).font(.footnote).foregroundStyle(.secondary).monospacedDigit()
            }
            .frame(maxWidth: .infinity, alignment: .leading).padding()
        }
        .background(Color(uiColor: .secondarySystemBackground))
    }

    @ViewBuilder private var reportControls: some View {
        if let record = tracker.record {
            if let reason = record.stopReason, !tracker.requiresRescan {
                Text("Last report · " + reason).font(.subheadline.bold())
            }
            HStack {
                Button(tracker.approved ? "Share report" : "Share last report") {
                    Task { await tracker.share() }
                }.buttonStyle(.borderedProminent).disabled(tracker.opening || tracker.exporting || tracker.selection != nil)
                Text("\(record.marks.count) recorded · Ungraded").font(.footnote)
            }
            if !tracker.approved {
                Text("The last confirmed report stays available until you confirm a new position or load another plan.")
                    .font(.footnote).foregroundStyle(.secondary)
            }
        }
    }

    private var adjustments: some View {
        Group {
            HStack {
                Text(String(format: "Heading %+.2f°", tracker.degrees)).monospacedDigit()
                Spacer()
                Button { tracker.degrees = max(-180, tracker.degrees - 0.05) } label: {
                    Image(systemName: "minus").frame(width: 44, height: 44).contentShape(Rectangle())
                }.accessibilityLabel("Subtract 0.05 degrees")
                Button { tracker.degrees = min(180, tracker.degrees + 0.05) } label: {
                    Image(systemName: "plus").frame(width: 44, height: 44).contentShape(Rectangle())
                }.accessibilityLabel("Add 0.05 degrees")
            }
            Slider(value: $tracker.degrees, in: -180...180, step: 0.05).accessibilityLabel("Heading adjustment")
            HStack {
                Text("Offset step")
                Picker("Offset step", selection: $step) {
                    Text("1 mm").tag(Float(0.001))
                    Text("10 mm").tag(Float(0.01))
                    Text("100 mm").tag(Float(0.1))
                }.pickerStyle(.segmented)
            }
            HStack {
                shift("Left", "arrow.left", XZ(-step,0))
                shift("Right", "arrow.right", XZ(step,0))
                shift("Forward", "arrow.up", XZ(0,-step))
                shift("Back", "arrow.down", XZ(0,step))
                Spacer()
                Text(String(format: "X %+.0f\nZ %+.0f mm", tracker.offset.x * 1000, tracker.offset.y * 1000))
                    .font(.caption.monospacedDigit())
            }
        }
    }

    private func shift(_ name: String, _ icon: String, _ delta: XZ) -> some View {
        Button { tracker.move(delta) } label: {
            Image(systemName: icon).frame(width: 44, height: 44).background(.white.opacity(0.12), in: .circle)
        }
        .accessibilityLabel(name).tint(.white)
    }
}
