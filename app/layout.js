import { Geist, Geist_Mono } from 'next/font/google';
import { CopilotProvider } from '@/components/CopilotContext.jsx';
import { NavShell } from '@/components/NavShell.jsx';
import './globals.css';

const sans = Geist({ subsets: ['latin'], variable: '--font-sans', display: 'swap' });
const mono = Geist_Mono({ subsets: ['latin'], variable: '--font-mono', display: 'swap' });

export const metadata = {
  title: {
    default: 'Knowledge Desk · Paraclete',
    template: '%s · Paraclete Knowledge Desk',
  },
  description: 'Organizational Company Knowledge Curation Cockpit, 1-Click Reviews, Drift Audit & Curator Copilot.',
};

export default function RootLayout({ children }) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`}>
      <body>
        <CopilotProvider>
          <NavShell>{children}</NavShell>
        </CopilotProvider>
      </body>
    </html>
  );
}
