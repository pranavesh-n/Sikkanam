import { ReactNode } from "react";
import { useLocation } from "react-router-dom";
import BottomNav from "./BottomNav";
import TopBar from "./TopBar";
import DesktopNav from "./DesktopNav";
import { Footer } from "./Footer";

interface AppShellProps {
  children: ReactNode;
}

const AppShell = ({ children }: AppShellProps) => {
  const { pathname } = useLocation();
  const isDocs = pathname === "/docs";
  const hideTop = pathname === "/" || pathname === "/maps" || isDocs;
  const hideFooter = pathname === "/maps" || pathname === "/ai" || isDocs;

  return (
    <div className="min-h-screen bg-background flex flex-col">
      {!isDocs && <DesktopNav />}
      <div className="md:hidden">{!hideTop && <TopBar />}</div>
      <main className={`flex-1 flex flex-col ${isDocs ? "" : "pb-20 md:pb-0"}`}>
        <div className="flex-1">{children}</div>
        {!hideFooter && <Footer />}
      </main>
      {!isDocs && <BottomNav />}
    </div>
  );
};

export default AppShell;
