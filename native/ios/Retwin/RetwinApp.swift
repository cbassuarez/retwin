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
    @State private var settings = false
    @State private var advanced = false
    // Pro floor plan tools stay off by default: the camera places the layout.
    // They are free in the preview. A paid build checks its entitlement here.
    @AppStorage("retwin.floorPlanTools") private var floorPlanTools = false
    @State private var choosingTape = false
    @Environment(\.accessibilityReduceMotion) private var still
    private let lime = Color(red: 190/255, green: 242/255, blue: 26/255)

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
                            let expanded = settings || tracker.phase == .manual || tracker.method != .grid
                            controls.frame(maxHeight: min(geometry.size.height * (expanded ? 0.54 : 0.39), expanded ? 530 : 294))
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
        .sheet(isPresented: $choosingTape) {
            if let plan = tracker.plan, let roll = plan.currentRoll, let record = tracker.record {
                TapeSheet(choices: plan.tapes, roll: roll, tracker: tracker, recordID: record.id)
                    .presentationDetents([.fraction(0.63), .large])
                    .presentationDragIndicator(.visible)
                    .preferredColorScheme(.light)
            }
        }
        .onChange(of: tracker.showsTapePicker) { _, available in if !available { choosingTape = false } }
        .onChange(of: tracker.phase) { _, _ in settings = false; advanced = false }
        .onChange(of: tracker.view == nil) { _, _ in settings = false; advanced = false }
        .onChange(of: tracker.selection) { _, _ in miss = "" }
        .onOpenURL { file in
            choosingTape = false
            guard file.isFileURL, file.lastPathComponent.lowercased().hasSuffix(".plan.retwin.json") else {
                tracker.error = Plan.Problem.invalid.localizedDescription
                return
            }
            if let record = tracker.record { replacement = .plan(file, record.id) }
            else { Task { await tracker.open(file) } }
        }
        .fileImporter(isPresented: $importing, allowedContentTypes: [.json]) { result in
            switch result {
            case .success(let file):
                if let record = tracker.record { replacement = .plan(file, record.id) }
                else { Task { await tracker.open(file) } }
            case .failure(let error): tracker.error = error.localizedDescription
            }
        }
        .confirmationDialog(fieldText("Replace the last report?"), isPresented: Binding(
            get: { replacement != nil }, set: { if !$0 { replacement = nil } }
        ), titleVisibility: .visible, presenting: replacement) { action in
            Button(fieldText("Replace report"), role: .destructive) {
                switch action {
                case .plan(let url, let id): Task { await tracker.open(url, replacing: id) }
                case .position(let id): tracker.approve(replacing: id)
                }
            }
            Button(fieldText("Keep report"), role: .cancel) {}
        } message: { _ in
            Text(fieldText("This removes the last report and its measurements from this app. To save a copy first, keep the report and choose Share last report."))
        }
        .alert("retwin", isPresented: Binding(get: { tracker.error != nil }, set: { if !$0 { tracker.error = nil } })) {
            Button(fieldText("OK")) { tracker.error = nil }
        } message: { Text(tracker.error ?? "") }
        .onChange(of: phase) { _, next in
            if next == .active { Task { await tracker.becameActive() } }
            if next == .background || (next != .active && tracker.view != nil) { tracker.stop() }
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
        .accessibilityLabel("retwin")
        .accessibilityAddTraits(.isHeader)
    }

    private var landing: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                returnMark
                Text("retwin").font(.headline).foregroundStyle(.secondary)
                Divider()
                if let plan = tracker.plan {
                    Text(plan.name).font(.largeTitle.bold())
                    if let note = plan.reviewNote {
                        VStack(alignment: .leading, spacing: 6) {
                            Label(fieldText("Preview only. Check the source independently before taping."), systemImage: "exclamationmark.triangle")
                                .font(.headline)
                            Text(fieldFormat("Scan note · %@", note)).font(.subheadline)
                        }
                        .padding(12).background(.orange.opacity(0.15), in: RoundedRectangle(cornerRadius: 10))
                    }
                    DisclosureGroup(fieldText("Plan details")) {
                        Text(fieldFormat("%ld lines   ·   %.2f × %.2f m", plan.lineCount, plan.size.x, plan.size.y))
                            .monospacedDigit()
                    }
                    Text(tracker.status)
                    reportControls
                    if tracker.supported {
                        Button(fieldText("Open camera")) { Task { await tracker.start() } }
                            .buttonStyle(.borderedProminent).controlSize(.large)
                            .disabled(tracker.opening || tracker.importFailed || tracker.exporting)
                        Label(tracker.depth ? fieldText("Depth and camera available") : fieldText("Camera and motion available"),
                              systemImage: "viewfinder").foregroundStyle(.secondary)
                    }
                } else {
                    Text(fieldText("Place a plan at full scale")).font(.largeTitle.bold())
                    Text(fieldText("Send a plan from Retwin. Transfer the .plan.retwin.json file to this device and open it here."))
                }
                Button(tracker.plan == nil ? fieldText("Open plan") : fieldText("Choose another plan")) { importing = true }
                    .buttonStyle(.bordered).controlSize(.large).disabled(tracker.opening || tracker.exporting)
                if tracker.opening { ProgressView(fieldText("Reading plan")) }
                if !tracker.supported {
                    Text(fieldText("Review the dimensions here. Live placement needs an iPhone or iPad with AR world tracking."))
                }
                Divider()
                Label(fieldText("Look around to find the floor."), systemImage: "camera.viewfinder")
                Label(fieldText("Move the outline into place."), systemImage: "hand.draw")
                Label(fieldText("Follow the tape and revisit it on camera."), systemImage: "arrow.triangle.turn.up.right.diamond")
                Text(fieldText("AR is a preview. Verify important marks and clearances independently."))
                    .foregroundStyle(.secondary)
                DisclosureGroup(fieldText("Privacy and reports")) {
                    Text(fieldText("Camera frames stay on this device. A report includes the plan, notes, position and manual checks. Save a copy before replacing a report or closing the app."))
                        .font(.footnote).foregroundStyle(.secondary)
                }
            }
            .frame(maxWidth: 540, alignment: .leading)
            .padding(24)
        }
    }

    private func camera(_ view: ARView) -> some View {
        CameraSurface(view: view)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .onTapGesture(coordinateSpace: .local) { tracker.pick($0) }
            .simultaneousGesture(DragGesture(minimumDistance: 3, coordinateSpace: .local)
                .onChanged { tracker.drag($0.startLocation, to: $0.location) }
                .onEnded { _ in tracker.endDrag() })
            .simultaneousGesture(RotateGesture()
                .onChanged { tracker.turn(Float($0.rotation.radians)) }
                .onEnded { _ in tracker.endTurn() })
            .overlay {
                if !tracker.requiresRescan && !tracker.recovering && tracker.proposed == nil {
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
            .overlay {
                if let cue = tracker.cue, !tracker.recovering && tracker.guidesReady {
                    guidance(cue)
                }
                if tracker.phase == .check && !tracker.recovering {
                    Image(systemName: "plus").font(.subheadline).foregroundStyle(.white)
                        .shadow(color: .black, radius: 2).allowsHitTesting(false)
                }
            }
            .overlay(alignment: .topLeading) {
                HStack {
                    Label(stage, systemImage: tracker.recovering || tracker.requiresRescan ? "pause.fill" : "viewfinder")
                        .foregroundStyle(tracker.requiresRescan ? .orange : lime).font(.subheadline.bold())
                    Text(fieldText("AR preview")).font(.footnote.weight(.medium)).foregroundStyle(.white)
                    Spacer()
                    if tracker.showsTapePicker, let plan = tracker.plan {
                        Button {
                            if plan.currentRoll == nil {
                                tracker.error = fieldText("This plan uses different rolls. Edit them in the workspace.")
                            } else {
                                choosingTape = true
                            }
                        } label: {
                            RollIcon(color: plan.currentRoll?.ink ?? .gray)
                                .frame(width: 28, height: 28)
                                .frame(width: 44, height: 44).contentShape(Rectangle())
                        }
                        .disabled(tracker.exporting || tracker.changingTape)
                        .accessibilityLabel(fieldText("Change tape"))
                        .accessibilityValue(plan.currentRoll.map { $0.description(plan.tapes.units) } ?? "")
                    }
                    Button(fieldText("Stop")) { tracker.stop() }.frame(minHeight: 44).fixedSize(horizontal: true, vertical: false)
                }
                .padding(.horizontal).background(.black.opacity(0.78)).tint(.white)
            }
            .clipped()
    }

    private func spanLabel(_ span: Float) -> String {
        guard tracker.measured != nil else { return fieldFormat("%.2f m", span) }
        let label = tracker.captures.count < 2 ? "A–B" : fieldFormat("%@ gap", tracker.nextMark)
        return fieldFormat("%@  %.0f mm", label, span * 1000)
    }

    private var markAction: String {
        if tracker.measured == nil { return tracker.hasCenter ? fieldText("Set direction") : fieldText("Set center") }
        return fieldFormat(tracker.captures.count < 2 ? "Set %@" : "Recheck %@", tracker.nextMark)
    }

    private var stage: String {
        if tracker.requiresRescan { return fieldText("Stop taping") }
        if tracker.recovering { return fieldText("Paused") }
        switch tracker.phase {
        case .place: return fieldText("Place")
        case .tape: return fieldText("Tape")
        case .check: return fieldText("Check")
        case .manual: return fieldText("Independent check")
        }
    }

    /// The ring always sits at the plan location. The offset arrow terminates
    /// there. Its length is an affordance, never a distance scale.
    private func guidance(_ cue: FieldTracker.Cue) -> some View {
        ZStack {
            switch cue.target {
            case .obstacle:
                Image(systemName: "exclamationmark.triangle.fill").font(.title)
            case .next:
                Image(systemName: "arrow.right.circle.fill").font(.title)
                    .rotationEffect(.radians(cue.angle))
            case .inspect:
                Circle().stroke(lineWidth: 2.5).frame(width: 26,height: 26)
            case .shift:
                Circle().stroke(lineWidth: 2.5).frame(width: 18,height: 18)
                Image(systemName: "arrow.right").font(.title.bold())
                    .offset(x: -26).rotationEffect(.radians(cue.angle))
            }
        }
        .foregroundStyle(cue.target == .shift || cue.target == .obstacle ? .orange : lime)
        .shadow(color: .black, radius: 2).position(cue.point).allowsHitTesting(false).accessibilityHidden(true)
    }

    private var controls: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                Text(tracker.status).font(.headline)
                    .accessibilityAddTraits(.isHeader)
                if tracker.plan?.reviewNote != nil {
                    Label(fieldText("Preview only · Verify the source before taping."), systemImage: "exclamationmark.triangle")
                        .font(.footnote.bold())
                }
                if !tracker.arrowNote.isEmpty {
                    Text(tracker.arrowNote).font(.subheadline).foregroundStyle(.secondary)
                }
                if tracker.requiresRescan {
                    Button(fieldText("Rescan")) { tracker.rescan() }.buttonStyle(PrimaryAction())
                    reportControls
                } else if tracker.recovering {
                    if tracker.canResume {
                        Button(fieldText("Review position")) { tracker.resume() }.buttonStyle(PrimaryAction())
                    }
                    Button(fieldText("Start over")) { tracker.rescan() }.frame(minHeight: 44)
                } else {
                    actions
                    if tracker.phase != .manual {
                        DisclosureGroup(isExpanded: $settings) {
                            reportControls
                            DisclosureGroup(isExpanded: $advanced) {
                                options.padding(.top, 8)
                            } label: {
                                Text(fieldText("Advanced")).frame(minHeight: 44)
                            }
                        } label: {
                            Label(fieldText("Settings"), systemImage: "slider.horizontal.3")
                                .frame(minHeight: 44)
                        }
                        .font(.subheadline)
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal).padding(.vertical, 14)
            .animation(still ? nil : .easeOut(duration: 0.17), value: tracker.phase)
        }
        .background(Color(uiColor: .secondarySystemBackground))
    }

    @ViewBuilder private var actions: some View {
        switch tracker.phase {
        case .place:
            if tracker.proposed != nil {
                if !tracker.caution.isEmpty {
                    Label(tracker.caution, systemImage: "exclamationmark.triangle")
                        .font(.subheadline).foregroundStyle(.orange)
                    if tracker.suggestion != nil {
                        Button(fieldText("Try nearby space")) { tracker.useSuggestion() }.buttonStyle(.bordered)
                    }
                } else if tracker.snapped {
                    Label(fieldText("Aligned with a wall"), systemImage: "rectangle.split.2x1").font(.footnote)
                } else if tracker.method == .grid {
                    Label(fieldText("On the floor grid"), systemImage: "square.grid.3x3").font(.footnote)
                } else if tracker.method == .walls {
                    Text(tracker.matchNote).font(.footnote)
                }
                Button(fieldText("Place here")) {
                    if let record = tracker.record { replacement = .position(record.id) }
                    else { tracker.approve() }
                }.buttonStyle(PrimaryAction()).disabled(!tracker.guidesReady || !tracker.centerSupported || tracker.exporting)
                Text(fieldText("Keep the path clear. Check position and scale independently.")).font(.footnote).foregroundStyle(.secondary)
            } else if tracker.method == .grid {
                Label(fieldText("The outline appears when the floor is steady."), systemImage: "viewfinder")
                    .font(.subheadline).foregroundStyle(.secondary)
            } else if tracker.method == .walls {
                if !tracker.matchNote.isEmpty { Text(tracker.matchNote).font(.subheadline) }
                Button(fieldText("Snap to grid")) { tracker.choose(.grid) }.buttonStyle(.bordered)
            } else {
                markControls
            }
        case .tape:
            Button(fieldText("Check tape")) { tracker.setPhase(.check) }.buttonStyle(PrimaryAction())
            HStack {
                Button(fieldText("Reverse")) { tracker.reverse() }
                Spacer()
                if tracker.multipleRuns { Button(fieldText("Next strip")) { tracker.nextRun() }; Spacer() }
                if tracker.record?.marks.isEmpty == true { Button(fieldText("Move layout")) { tracker.moveAgain() } }
            }.frame(minHeight: 44).font(.subheadline)
        case .check:
            if tracker.arrowNote.isEmpty {
                Text(fieldText("Look down at a straight stretch. The virtual tape is hidden."))
                    .font(.subheadline).foregroundStyle(.secondary)
            }
            Button(fieldText("Back to tape")) { tracker.setPhase(.tape) }.buttonStyle(PrimaryAction())
        case .manual:
            independentCheck
        }
    }

    private var markControls: some View {
        VStack(alignment: .leading, spacing: 10) {
            if let marks = tracker.measured, let plan = tracker.plan {
                Text(fieldFormat("Step %ld of 4   ·   A → B → A → B", tracker.captures.count + 1))
                    .font(.subheadline.bold().monospacedDigit())
                Text(marks.setup + " " + marks.extent(center: plan.center, size: plan.size))
                    .font(.subheadline).foregroundStyle(.secondary)
            } else {
                Text(tracker.hasCenter ? fieldText("Aim toward the plan’s right edge. Use a long span.") : fieldText("Aim at the middle of the layout."))
                    .font(.subheadline).foregroundStyle(.secondary)
            }
            Button(markAction) { tracker.setPoint() }.buttonStyle(PrimaryAction()).disabled(!tracker.canSetPoint)
            HStack {
                if tracker.hasCenter {
                    Button(tracker.measured == nil ? fieldText("Redo center") : fieldText("Restart marks")) { tracker.restartCenter() }
                    Spacer()
                }
                Button(fieldText("Snap to grid")) { tracker.choose(.grid) }
            }.frame(minHeight: 44)
        }
    }

    private var options: some View {
        VStack(alignment: .leading, spacing: 14) {
            if !tracker.approved {
                Toggle(isOn: Binding(
                    get: { floorPlanTools },
                    set: { on in
                        floorPlanTools = on
                        if !on && tracker.method != .grid { tracker.choose(.grid) }
                    }
                )) {
                    VStack(alignment: .leading, spacing: 2) {
                        HStack(spacing: 6) {
                            Text(fieldText("Floor plan tools"))
                            Text(fieldText("Pro")).font(.caption2.weight(.semibold)).foregroundStyle(.secondary)
                                .padding(.horizontal, 5)
                                .overlay(RoundedRectangle(cornerRadius: 4).stroke(Color.secondary.opacity(0.5)))
                        }
                        Text(fieldText("Refine the room that the camera saw. Free in the preview."))
                            .font(.footnote).foregroundStyle(.secondary)
                    }
                }.frame(minHeight: 44)
                if floorPlanTools {
                    Menu(fieldText("Place in room")) {
                        Picker(fieldText("Placement method"), selection: Binding(
                            get: { tracker.method },
                            set: { if $0 != tracker.method { tracker.choose($0) } }
                        )) {
                            Text(fieldText("Snap to grid")).tag(FieldTracker.Method.grid)
                            Text(fieldText("Aim center and direction")).tag(FieldTracker.Method.sight)
                            if tracker.plan?.measuredMarks != nil {
                                Text(fieldText("Use two marks")).tag(FieldTracker.Method.marks)
                            }
                            Text(fieldText("Match shared walls")).tag(FieldTracker.Method.walls)
                        }.pickerStyle(.inline)
                    }.buttonStyle(.bordered).controlSize(.large)
                    if tracker.proposed != nil {
                        if !tracker.matchNote.isEmpty { Text(tracker.matchNote) }
                        if tracker.method != .grid { adjustments }
                    }
                }
            } else {
                Button(fieldText("Record an independent check")) { tracker.setPhase(.manual) }.buttonStyle(.bordered)
            }
            Button(fieldText("Rescan floor")) { tracker.rescan() }.buttonStyle(.bordered)
            Text(tracker.diagnostics).font(.footnote).foregroundStyle(.secondary).monospacedDigit()
        }.frame(maxWidth: .infinity, alignment: .leading)
    }

    private var independentCheck: some View {
        VStack(alignment: .leading, spacing: 10) {
            Toggle(fieldText("I checked the floor, scale and direction against independent marks."), isOn: $tracker.independentlyChecked)
                .disabled(!tracker.guidesReady)
            if let point = tracker.selection {
                Text(fieldFormat("%@ · Point %ld", point.label, point.index + 1)).font(.subheadline.bold())
                HStack {
                    TextField(fieldText("Miss in mm"), text: $miss).textFieldStyle(.roundedBorder).keyboardType(.decimalPad)
                    Button(fieldText("Record")) { tracker.recordMiss(miss, at: point) }
                        .buttonStyle(.borderedProminent).disabled(miss.isEmpty || !tracker.independentlyChecked)
                    Button(fieldText("Cancel")) { tracker.clearPoint() }
                }
            }
            Button(fieldText("Back to tape")) { tracker.setPhase(.tape) }.buttonStyle(.bordered)
            reportControls
        }
    }

    @ViewBuilder private var reportControls: some View {
        if let record = tracker.record {
            if let reason = record.stopReason, !tracker.requiresRescan {
                Text(fieldFormat("Last report · %@", reason)).font(.subheadline.bold())
            }
            HStack {
                Button(tracker.approved ? fieldText("Share report") : fieldText("Share last report")) {
                    Task { await tracker.share() }
                }.buttonStyle(.borderedProminent).disabled(tracker.opening || tracker.exporting || tracker.selection != nil)
                Text(fieldFormat("%ld recorded · Ungraded", record.marks.count)).font(.footnote)
            }
            if !tracker.approved {
                Text(fieldText("The last confirmed report stays available until you confirm a new position or load another plan."))
                    .font(.footnote).foregroundStyle(.secondary)
            }
        }
    }

    private var adjustments: some View {
        Group {
            HStack {
                Text(fieldFormat("Heading %+.2f°", tracker.degrees)).monospacedDigit()
                Spacer()
                Button { tracker.degrees = max(-180, tracker.degrees - 0.05) } label: {
                    Image(systemName: "minus").frame(width: 44, height: 44).contentShape(Rectangle())
                }.accessibilityLabel(fieldText("Subtract 0.05 degrees"))
                Button { tracker.degrees = min(180, tracker.degrees + 0.05) } label: {
                    Image(systemName: "plus").frame(width: 44, height: 44).contentShape(Rectangle())
                }.accessibilityLabel(fieldText("Add 0.05 degrees"))
            }
            Slider(value: $tracker.degrees, in: -180...180, step: 0.05).accessibilityLabel(fieldText("Heading adjustment"))
            HStack {
                Text(fieldText("Offset step"))
                Picker(fieldText("Offset step"), selection: $step) {
                    Text("1 mm").tag(Float(0.001))
                    Text("10 mm").tag(Float(0.01))
                    Text("100 mm").tag(Float(0.1))
                }.pickerStyle(.segmented)
            }
            HStack {
                shift(fieldText("Left"), "arrow.left", XZ(-step,0))
                shift(fieldText("Right"), "arrow.right", XZ(step,0))
                shift(fieldText("Forward"), "arrow.up", XZ(0,-step))
                shift(fieldText("Back"), "arrow.down", XZ(0,step))
                Spacer()
                Text(fieldFormat("X %+.0f\nZ %+.0f mm", tracker.offset.x * 1000, tracker.offset.y * 1000))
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

private extension TapeChoices.Roll {
    var ink: Color { Color(red: Double(color.x)/255, green: Double(color.y)/255, blue: Double(color.z)/255) }
    var modelName: String { [brand,name].filter { !$0.isEmpty }.joined(separator: " ") }
    func description(_ units: String) -> String {
        [modelName, widthLabel(width, units: units), colorName].joined(separator: " · ")
    }
}

private func widthLabel(_ width: Double, units: String) -> String {
    let number = units == "in" ? width / 0.0254 : width * 1000
    return number.formatted(.number.precision(.fractionLength(0...3))) + " " + units
}

/// The same silhouette and ink as the roll control in the web camera.
private struct RollIcon: View {
    let color: Color
    var body: some View {
        Canvas { context, size in
            context.scaleBy(x: size.width/26, y: size.height/26)
            var path = Path()
            path.addArc(center: CGPoint(x: 11, y: 12), radius: 9, startAngle: .degrees(90),
                        endAngle: .degrees(394), clockwise: false)
            path.addLine(to: CGPoint(x: 24, y: 17))
            path.addLine(to: CGPoint(x: 24, y: 21))
            path.closeSubpath()
            path.addEllipse(in: CGRect(x: 7,y: 8,width: 8,height: 8))
            context.fill(path, with: .color(color), style: FillStyle(eoFill: true))
            context.stroke(path, with: .color(.white.opacity(0.92)), lineWidth: 1.3)
        }.accessibilityHidden(true)
    }
}

private struct TapeSheet: View {
    let choices: TapeChoices
    let roll: TapeChoices.Roll
    @ObservedObject var tracker: FieldTracker
    let recordID: UUID
    @State private var draft: TapeChoices.Roll
    @State private var message: String?
    @Environment(\.dismiss) private var dismiss
    private let blue = Color(red: 0, green: 89/255, blue: 189/255)

    init(choices: TapeChoices, roll: TapeChoices.Roll, tracker: FieldTracker, recordID: UUID) {
        self.choices = choices
        self.roll = roll
        self.tracker = tracker
        self.recordID = recordID
        _draft = State(initialValue: roll)
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    LabeledContent(fieldText("Model")) {
                        Picker(fieldText("Model"), selection: Binding(
                            get: { draft.model },
                            set: { draft = choices.selection(model: $0, current: draft) }
                        )) {
                            ForEach(choices.models) { model in
                                Text(model.modelName).tag(model.model)
                            }
                        }.labelsHidden().pickerStyle(.menu)
                    }
                    .frame(minHeight: 44)
                    Divider()
                    Text(fieldText("Width")).font(.subheadline.bold())
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 88),spacing: 8)]) {
                        ForEach(choices.widths(for: draft), id: \.self) { width in
                            let selected = width == draft.width
                            Button {
                                draft = choices.selection(model: draft.model, current: draft, width: width)
                            } label: {
                                Text(widthLabel(width, units: choices.units)).font(.subheadline.monospacedDigit())
                                    .frame(maxWidth: .infinity, minHeight: 44)
                                    .foregroundStyle(selected ? Color.white : .primary)
                                    .background(selected ? blue : Color(uiColor: .secondarySystemBackground),
                                                in: RoundedRectangle(cornerRadius: 8))
                            }.accessibilityAddTraits(selected ? .isSelected : [])
                        }
                    }
                    Divider()
                    HStack {
                        Text(fieldText("Color")).font(.subheadline.bold())
                        Spacer()
                        Text(draft.colorName).font(.subheadline)
                    }
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 44),spacing: 6)]) {
                        ForEach(choices.colors(for: draft)) { ink in
                            let selected = ink.id == draft.id
                            Button { draft = ink } label: {
                                Circle().fill(ink.ink)
                                    .overlay(Circle().strokeBorder(Color.black.opacity(0.2)))
                                    .frame(width: 34, height: 34)
                                    .frame(width: 44, height: 44)
                                    .overlay(Circle().strokeBorder(selected ? blue : .clear, lineWidth: 3))
                            }
                            .accessibilityLabel(ink.colorName)
                            .accessibilityAddTraits(selected ? .isSelected : [])
                        }
                    }
                    if let original = choices.options.first {
                        Button {
                            draft = original
                        } label: {
                            Label(fieldText("Original roll"), systemImage: "arrow.uturn.backward")
                                .frame(minHeight: 44)
                        }.disabled(draft.id.isEmpty)
                    }
                }
                .padding(.horizontal, 22).padding(.bottom, 14)
                .disabled(tracker.changingTape)
            }
            .safeAreaInset(edge: .bottom) {
                VStack(spacing: 10) {
                    if let message {
                        Label(message, systemImage: "exclamationmark.triangle")
                            .font(.subheadline).foregroundStyle(.primary)
                    }
                    Button {
                        let selected = draft.id
                        Task {
                            if let problem = await tracker.changeTape(selected, for: recordID) { message = problem }
                            else { dismiss() }
                        }
                    } label: {
                        if tracker.changingTape { ProgressView().tint(.white) }
                        else { Text(fieldText("Use this roll")) }
                    }
                    .buttonStyle(PrimaryAction())
                    .disabled(draft.id == roll.id || tracker.changingTape)
                }
                .padding(.horizontal,22).padding(.vertical,12).background(.regularMaterial)
            }
            .navigationTitle(fieldText("Change tape"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(fieldText("Cancel")) { dismiss() }.disabled(tracker.changingTape)
                }
            }
            .onChange(of: draft.id) { _, _ in message = nil }
        }
        .interactiveDismissDisabled(tracker.changingTape)
        .tint(blue)
    }
}

private struct PrimaryAction: ButtonStyle {
    @Environment(\.isEnabled) private var enabled
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.font(.headline).foregroundStyle(.white)
            .frame(maxWidth: .infinity, minHeight: 50)
            .background(Color(red: 0, green: 89/255, blue: 189/255), in: RoundedRectangle(cornerRadius: 8))
            .opacity(enabled ? (configuration.isPressed ? 0.75 : 1) : 0.5)
    }
}
