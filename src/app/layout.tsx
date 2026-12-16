import type { Metadata, Viewport } from "next";
import { connection } from "next/server";
import { staticExport } from "@/services/config";
import "@fontsource-variable/dm-sans/wght.css";
import "@fontsource/instrument-serif/400.css";
import "@fontsource/instrument-serif/400-italic.css";
import "@/styles/tokens.css";
import "@/styles/globals.css";

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
};

export const metadata: Metadata = {
  title: { default: "WADE — A study workspace built around evidence", template: "%s | WADE" },
  description: "Ask questions about your course materials and follow answers back to their sources.",
  icons: { icon: "/brand/wade-favicon.svg" },
};

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  if (!staticExport) await connection();
  return <html lang="en"><body><a className="skip-link" href="#main-content">Skip to content</a>{children}</body></html>;
}
