import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/site";

// Only the public landing page: the other public pages are sign-up forms and legal drafts.
export default function sitemap(): MetadataRoute.Sitemap {
  return [{ url: `${SITE_URL}/`, changeFrequency: "monthly", priority: 1 }];
}
