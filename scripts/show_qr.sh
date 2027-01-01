#!/bin/bash
# スマホで相場の画面を開くためのQRコードを、このMacの画面に出す（中に価格を開く鍵が入っているので、人に見せない・送らない）
set -euo pipefail
HOME_DIR="$HOME/Library/Application Support/onepiece-card-watch"
PNG="$HOME_DIR/open_on_phone.png"
umask 077
PRICE_KEY_FILE="$HOME_DIR/price_key.txt" PNG="$PNG" swift - <<'SWIFT'
import AppKit
import CoreImage
let env = ProcessInfo.processInfo.environment
let key = try! String(contentsOfFile: env["PRICE_KEY_FILE"]!, encoding: .utf8).trimmingCharacters(in: .whitespacesAndNewlines)
let filter = CIFilter(name: "CIQRCodeGenerator")!
filter.setValue("https://kk1059greenapple-ops.github.io/onepiece-card-watch/#k=\(key)".data(using: .utf8), forKey: "inputMessage")
filter.setValue("M", forKey: "inputCorrectionLevel")
let code = filter.outputImage!.transformed(by: CGAffineTransform(scaleX: 12, y: 12))
let all = code.composited(over: CIImage(color: .white).cropped(to: code.extent.insetBy(dx: -48, dy: -48)))
try! NSBitmapImageRep(ciImage: all).representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: env["PNG"]!))
SWIFT
[ "${1:-}" = "--no-open" ] || open "$PNG"
