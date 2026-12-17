import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "JeevanVoice · 108 Emergency Medical Triage & Dispatch",
  description:
    "Real-time multilingual emergency medical triage and 108 ALS ambulance dispatch platform.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link
          rel="preconnect"
          href="https://fonts.gstatic.com"
          crossOrigin="anonymous"
        />
        <link
          href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;600&family=Noto+Sans+Devanagari:wght@400;500;600;700&family=Noto+Sans+Tamil:wght@400;500;600;700&display=swap"
          rel="stylesheet"
        />
      </head>
      <body className="min-h-screen bg-[#041A3B] text-white antialiased">
        {children}
      </body>
    </html>
  );
}
