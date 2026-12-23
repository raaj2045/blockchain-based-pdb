import { Inter as FontSans } from "next/font/google";
import "./globals.css";

import { cn } from "@/lib/utils"
import { Providers } from "@/components/providers"

const fontSans = FontSans({
  subsets: ["latin"],
  variable: "--font-sans",
})

export const metadata = {
  title: "BDB · Political Donation Bonds",
  description: "Blockchain-based Political Donation Bond DApp (local Hardhat demo)",
};

// Screenshots (NEXT_PUBLIC_SCREENSHOT_MODE=1): blank space below the content, so the e2e test can scroll
// any card to the top of the viewport even when it is the last one on the page.
const SCREENSHOT_MODE = process.env.NEXT_PUBLIC_SCREENSHOT_MODE === "1"

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body className={cn(
          "min-h-screen bg-slate-50 font-sans antialiased",
          fontSans.variable
        )}>
        <Providers>{children}</Providers>
        {SCREENSHOT_MODE && <div aria-hidden="true" className="h-screen" />}
      </body>
    </html>
  );
}
