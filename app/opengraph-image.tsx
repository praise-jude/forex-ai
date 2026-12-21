import { ImageResponse } from "next/og";
import { BRAND_OG_DATA_URL } from "@/lib/brandOgImage";

// The preview card shown when the link is shared on WhatsApp, Facebook and the like.
export const alt = "Forex AI: forex autopilot and trading assistant";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={BRAND_OG_DATA_URL} alt="" width={1200} height={630} />
    ),
    size,
  );
}
