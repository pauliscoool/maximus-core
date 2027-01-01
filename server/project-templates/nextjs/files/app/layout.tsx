import type { ReactNode } from 'react';
import './globals.css';

// Wraps every page: put your header or footer here.
export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
