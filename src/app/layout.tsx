import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { ToastProvider } from "@/components/ui";
import "./globals.css";

export const metadata: Metadata = {
  title: "StockMix Agent — autonomous AI marketing for any niche",
  description:
    "Brief the agent on who to reach and what to promote. It builds the playbook, finds and qualifies leads, writes personal emails with Gemini, sends through Brevo and follows up.",
};

export const viewport: Viewport = { themeColor: "#05060a" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="noise">
        <ToastProvider>{children}</ToastProvider>
      </body>
    </html>
  );
}
