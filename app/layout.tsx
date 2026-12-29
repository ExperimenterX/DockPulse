import type { Metadata } from 'next';
import { Manrope, JetBrains_Mono } from 'next/font/google';
import './globals.css';

const manrope = Manrope({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-manrope',
  display: 'swap',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-jetbrains-mono',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'DockPulse — Local Developer Observability Hub',
  description:
    'Local developer observability hub for Docker containers, service topology, unified logs, bare-metal processes, and Chrome tab memory — paired with the complete downloadable Go + React codebase.',
  openGraph: {
    title: 'DockPulse — Local Developer Observability Hub',
    description:
      'Monitor Docker Compose topology, stream unified logs, manage bare-metal dev processes, close heavy Chrome tabs, and export the complete Go source bundle.',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'DockPulse — Local Developer Observability Hub',
    description:
      'Monitor Docker Compose topology, stream unified logs, manage bare-metal dev processes, close heavy Chrome tabs, and export the complete Go source bundle.',
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={`${manrope.variable} ${jetbrainsMono.variable} dark`}>
      <body
        className="bg-[#0B0D11] text-[#EDF0F5] font-sans antialiased selection:bg-[#3B82F6]/30 selection:text-white overflow-x-hidden"
        suppressHydrationWarning
      >
        {children}
      </body>
    </html>
  );
}
