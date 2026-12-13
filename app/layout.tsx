import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { AutoReloadOnDeploy } from "@/components/AutoReloadOnDeploy";
import { PwaRegister } from "@/components/PwaRegister";
import { SITE_URL } from "@/lib/site";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: "Forex AI — JUDE Trading Assistant",
  description: "Forex autopilot dashboard with the JUDE voice trade assistant, MetaApi/Exness execution, and an AI risk guardian.",
  appleWebApp: { title: "Forex AI", statusBarStyle: "black-translucent" },
};

export const viewport: Viewport = {
  themeColor: "#09090b",
  colorScheme: "dark",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        {children}
        <PwaRegister />
        <AutoReloadOnDeploy />
      </body>
    </html>
  );
}
