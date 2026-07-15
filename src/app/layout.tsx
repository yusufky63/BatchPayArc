import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";

import "./globals.css";
import { Providers } from "./providers";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  metadataBase: new URL("https://batchpayarc.vercel.app"),
  title: {
    default: "BatchPayArc — Resumable bulk USDC on Arc",
    template: "%s · BatchPayArc",
  },
  description:
    "Send test USDC through verified, resumable Arc Testnet batches of up to 100 transfers per transaction.",
  applicationName: "BatchPayArc",
  openGraph: {
    title: "BatchPayArc — Many payouts, one motion.",
    description:
      "Non-custodial, resumable bulk USDC payouts built on Arc Testnet.",
    url: "/",
    siteName: "BatchPayArc",
    type: "website",
  },
  twitter: {
    card: "summary",
    title: "BatchPayArc — Many payouts, one motion.",
    description:
      "Non-custodial, resumable bulk USDC payouts built on Arc Testnet.",
  },
  robots: { index: true, follow: true },
};

export const viewport: Viewport = {
  colorScheme: "dark",
  themeColor: "#2f578c",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable}`}>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
