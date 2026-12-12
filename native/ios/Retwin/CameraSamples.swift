import ARKit

/// No images, masks or depth buffers survive the delegate callback. Use an
/// uncomposited frame so that the detector can never read its own guide.
struct CameraSamples {
    let frame: ARFrame
    let lens: CameraLens

    init(_ frame: ARFrame) {
        self.frame = frame
        let image = frame.camera.imageResolution
        lens = CameraLens(world: frame.camera.transform, lens: frame.camera.intrinsics,
                          size: XZ(Float(image.width),Float(image.height)))
    }

    /// Sample a regular grid of high-confidence depth returns. The same 3D
    /// filter works for both portrait and landscape. Reject repeated isolated
    /// points later and use only for guidance, never scale or grade.
    func floorSamples(floorY: Float) -> (raised: [XZ], centerBlocked: Bool) {
        guard let depth = frame.sceneDepth, let confidence = depth.confidenceMap else { return ([],false) }
        let pixels = depth.depthMap
        let w = CVPixelBufferGetWidth(pixels), h = CVPixelBufferGetHeight(pixels)
        guard w > 0, h > 0, CVPixelBufferGetWidth(confidence) == w, CVPixelBufferGetHeight(confidence) == h,
              CVPixelBufferGetPixelFormatType(pixels) == kCVPixelFormatType_DepthFloat32,
              CVPixelBufferGetPixelFormatType(confidence) == kCVPixelFormatType_OneComponent8,
              CVPixelBufferLockBaseAddress(pixels,.readOnly) == kCVReturnSuccess else { return ([],false) }
        defer { CVPixelBufferUnlockBaseAddress(pixels,.readOnly) }
        guard CVPixelBufferLockBaseAddress(confidence,.readOnly) == kCVReturnSuccess else { return ([],false) }
        defer { CVPixelBufferUnlockBaseAddress(confidence,.readOnly) }
        guard let data = CVPixelBufferGetBaseAddress(pixels),
              let mask = CVPixelBufferGetBaseAddress(confidence) else { return ([],false) }
        let strideZ = CVPixelBufferGetBytesPerRow(pixels)
        let strideC = CVPixelBufferGetBytesPerRow(confidence)
        let scale = lens.size / XZ(Float(w),Float(h))
        var raised = [XZ](), blocked = 0
        for row in stride(from: 0, to: h, by: max(1,h/28)) {
            let z = data.advanced(by: row * strideZ).assumingMemoryBound(to: Float.self)
            let valid = mask.advanced(by: row * strideC).assumingMemoryBound(to: UInt8.self)
            for col in stride(from: 0, to: w, by: max(1,w/36))
                where valid[col] == ARConfidenceLevel.high.rawValue && (0.2...4.5).contains(z[col]) {
                let p = lens.unproject((XZ(Float(col),Float(row)) + 0.5) * scale, depth: z[col])
                guard p.y - floorY > 0.09, p.y - floorY < 2.2 else { continue }
                raised.append(XZ(p.x,p.z))
                if abs(col-w/2) <= w/20 && abs(row-h/2) <= h/20 { blocked += 1 }
            }
        }
        return (raised,blocked >= 3)
    }

    func offset(_ line: TapeRoute.Profile, model: simd_float4x4) -> Float? {
        func project(_ p: XZ) -> XZ? {
            let world = model * SIMD4(p.x,0,p.y,1)
            return lens.image(XYZ(world.x,world.y,world.z))
        }
        // Demand a usable pixel baseline across the stock. Oblique or distant
        // tape can collapse below reliable chroma resolution.
        guard let left = project(line.center - line.normal * (line.width/2)),
              let right = project(line.center + line.normal * (line.width/2)),
              let center = project(line.center),
              let next = project(line.center + line.step * line.along),
              simd_distance(left,right) >= 14,
              simd_distance(center,next) >= 3 else { return nil }
        let raw = frame.capturedImage
        guard CVPixelBufferGetPixelFormatType(raw) == kCVPixelFormatType_420YpCbCr8BiPlanarFullRange,
              CVPixelBufferGetPlaneCount(raw) == 2,
              CVPixelBufferLockBaseAddress(raw,.readOnly) == kCVReturnSuccess else { return nil }
        defer { CVPixelBufferUnlockBaseAddress(raw,.readOnly) }
        guard let luma = CVPixelBufferGetBaseAddressOfPlane(raw,0)?.assumingMemoryBound(to: UInt8.self),
              let chroma = CVPixelBufferGetBaseAddressOfPlane(raw,1)?.assumingMemoryBound(to: UInt8.self) else { return nil }
        let yStride = CVPixelBufferGetBytesPerRowOfPlane(raw,0), cStride = CVPixelBufferGetBytesPerRowOfPlane(raw,1)
        let width = CVPixelBufferGetWidthOfPlane(raw,0), height = CVPixelBufferGetHeightOfPlane(raw,0)
        guard CVPixelBufferGetWidthOfPlane(raw,1) * 2 == width, CVPixelBufferGetHeightOfPlane(raw,1) * 2 == height,
              width == Int(lens.size.x), height == Int(lens.size.y) else { return nil }
        return TapeDetector.offset(line) { p in
            guard let pixel = project(p) else { return nil }
            let x = Int(pixel.x), y = Int(pixel.y), uv = y / 2 * cStride + x / 2 * 2
            return XYZ(Float(luma[y*yStride+x]),Float(chroma[uv]),Float(chroma[uv+1]))
        }
    }
}
