/**
 * The eSkoolia logo on a clear background, so it sits on any page colour.
 * "full" is the whole name with its turban and glasses; "mark" is only the face, for narrow places.
 */
export function BrandLogo({ variant = "full", height = 40, onDark = false }: { variant?: "full" | "mark"; height?: number; onDark?: boolean }) {
  if (variant === "mark") return <img src="/brand/mark.png" alt="eSkoolia" width={height} height={height} style={{ display: "block", flexShrink: 0 }} />;
  // Width is given too, so the menu beside it does not jump while the picture loads.
  const size = { width: Math.round((height * 720) / 301), height };
  return <img src={onDark ? "/brand/logo-white.png" : "/brand/logo.png"} alt="eSkoolia" {...size} style={{ display: "block", flexShrink: 0, objectFit: "contain" }} />;
}
