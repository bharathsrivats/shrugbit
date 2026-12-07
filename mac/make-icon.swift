// Draws the Shrugbit app icon (a keyhole on a dark rounded square) at every size macOS wants, into an .iconset folder.
// Usage: swift mac/make-icon.swift <output.iconset>   then   iconutil -c icns <output.iconset>
import AppKit

let out = URL(fileURLWithPath: CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "AppIcon.iconset")
try? FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)

func draw(_ px: Int) -> Data {
    let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: px, pixelsHigh: px, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
    let s = CGFloat(px)
    // macOS icons leave a margin around the rounded square (about 10% each side).
    let box = NSRect(x: s * 0.1, y: s * 0.1, width: s * 0.8, height: s * 0.8)
    let path = NSBezierPath(roundedRect: box, xRadius: s * 0.18, yRadius: s * 0.18)
    NSGradient(starting: NSColor(white: 0.17, alpha: 1), ending: NSColor(white: 0.04, alpha: 1))!.draw(in: path, angle: -90)
    NSColor(white: 1, alpha: 0.08).setStroke()
    path.lineWidth = max(1, s * 0.004)
    path.stroke()
    // The keyhole: a circle over a tapering slot.
    NSColor(white: 0.96, alpha: 1).setFill()
    let r = s * 0.105
    let cx = s * 0.5, cy = s * 0.56
    NSBezierPath(ovalIn: NSRect(x: cx - r, y: cy - r, width: r * 2, height: r * 2)).fill()
    let slot = NSBezierPath()
    slot.move(to: NSPoint(x: cx - s * 0.05, y: cy - r * 0.6))
    slot.line(to: NSPoint(x: cx + s * 0.05, y: cy - r * 0.6))
    slot.line(to: NSPoint(x: cx + s * 0.085, y: s * 0.29))
    slot.line(to: NSPoint(x: cx - s * 0.085, y: s * 0.29))
    slot.close()
    slot.fill()
    NSGraphicsContext.restoreGraphicsState()
    return rep.representation(using: .png, properties: [:])!
}

for (base, scale) in [(16, 1), (16, 2), (32, 1), (32, 2), (128, 1), (128, 2), (256, 1), (256, 2), (512, 1), (512, 2)] {
    let name = scale == 1 ? "icon_\(base)x\(base).png" : "icon_\(base)x\(base)@2x.png"
    try! draw(base * scale).write(to: out.appendingPathComponent(name))
}
print("wrote \(out.path)")
