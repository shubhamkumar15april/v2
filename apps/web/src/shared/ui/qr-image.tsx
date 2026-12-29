import React, { useMemo } from "react";
import { qrSvg } from "@/shared/lib/qr-svg";

/** A QR code drawn as one SVG path, always black on white so every phone reads it in dark mode too. */
export function QrImage({
  text,
  label,
  side,
  ...rest
}: { text: string; label: string; side: number } & Omit<React.SVGProps<SVGSVGElement>, "children">) {
  const qr = useMemo(() => qrSvg(text), [text]);
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${qr.size} ${qr.size}`}
      width={side}
      height={side}
      shapeRendering="crispEdges"
      className="shrink-0 rounded-md"
      {...rest}
    >
      <rect width={qr.size} height={qr.size} fill="#ffffff" />
      <path d={qr.path} fill="#000000" />
    </svg>
  );
}
