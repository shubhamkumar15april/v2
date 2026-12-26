// Draws a QR code as one SVG path, so the payment QR renders and prints without canvas or injected markup.
import { encode } from "uqr";

export interface QrSvg {
  /** Width and height in modules, quiet zone included. */
  size: number;
  /** One `M x y h1v1h-1z` square per dark module. */
  path: string;
}

/** Medium error correction and the 4-module quiet zone scanners expect. */
export function qrSvg(text: string): QrSvg {
  const { data, size } = encode(text, { ecc: "M", border: 4 });
  const parts: string[] = [];
  for (let y = 0; y < size; y++) {
    const row = data[y] ?? [];
    for (let x = 0; x < size; x++) {
      if (row[x]) parts.push(`M${x} ${y}h1v1h-1z`);
    }
  }
  return { size, path: parts.join("") };
}
