import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Bakery PO Automation",
  description: "Distribution to Kitchen PO Automation with Dispatch Mapping, Hamper Expansion & Version Lock",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
