import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "HIGHWAY-SHIELD | NH-44 Live Fog & Blackspot Dispatch",
  description:
    "Dynamic Highway Fog & Accident Blackspot Dispatch System powered by live Open-Meteo telemetry and Google OR-Tools CP-SAT optimization across NH-44.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-[#07090d] text-[#e6edf3] antialiased">
        {children}
      </body>
    </html>
  );
}
