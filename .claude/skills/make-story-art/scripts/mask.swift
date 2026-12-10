import Foundation
import Vision
import CoreImage
import AppKit

// usage: swift mask.swift <in.png> <mask-out.png> ... (pairs). Writes a grey mask of the foreground with Apple's on-device segmentation.
let args = Array(CommandLine.arguments.dropFirst())
let context = CIContext()
var i = 0
while i + 1 < args.count {
  let input = URL(fileURLWithPath: args[i]), output = URL(fileURLWithPath: args[i + 1])
  i += 2
  let request = VNGenerateForegroundInstanceMaskRequest()
  let handler = VNImageRequestHandler(url: input)
  do {
    try handler.perform([request])
    guard let result = request.results?.first else { print("no foreground: \(input.lastPathComponent)"); continue }
    let buffer = try result.generateScaledMaskForImage(forInstances: result.allInstances, from: handler)
    let ci = CIImage(cvPixelBuffer: buffer)
    try context.writePNGRepresentation(of: ci, to: output, format: .L8, colorSpace: CGColorSpaceCreateDeviceGray())
    print("ok \(input.lastPathComponent) instances=\(result.allInstances.count)")
  } catch { print("failed \(input.lastPathComponent): \(error)") }
}
