import { ImageResponse } from "next/og";
import { SITE_NAME } from "@/lib/site";

// The preview card shown when the link is shared on WhatsApp, Facebook and the like.
export const alt = "Forex AI: forex autopilot and trading assistant";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          padding: 96,
          background: "#09090b",
          color: "#f4f4f5",
        }}
      >
        <div style={{ fontSize: 112, fontWeight: 700 }}>{SITE_NAME}</div>
        <div style={{ fontSize: 44, marginTop: 24, color: "#a1a1aa" }}>Forex autopilot and trading assistant</div>
      </div>
    ),
    size,
  );
}
