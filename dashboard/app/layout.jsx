import './globals.css';
import Sidebar from '@/components/Sidebar';
import LogPanel from '@/components/LogPanel';

export const metadata = {
  title: 'career-ops dashboard',
  description: 'US-only job search pipeline dashboard',
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body className="min-h-screen">
        <div className="flex min-h-screen">
          <Sidebar />
          <main className="flex-1 min-w-0 px-8 py-6 overflow-x-hidden">{children}</main>
        </div>
        <LogPanel />
      </body>
    </html>
  );
}
