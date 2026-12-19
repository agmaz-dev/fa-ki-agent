import type { Metadata, Viewport } from "next";
import "./fonts.css";
import "./globals.css";
import { ThemeProvider } from "@/components/ThemeProvider";
import { accentScript } from "@/lib/accent";
import { FONT_STORAGE_KEY, fontCssValueById } from "@/lib/fonts";
import {
  SIDEBAR_COLLAPSED_ATTRIBUTE,
  SIDEBAR_COLLAPSED_STORAGE_KEY,
} from "@/lib/sidebar";

// Blocking script: apply the stored font to --app-font-sans before first paint
// (mirrors how next-themes applies the theme class). Default id has no map entry,
// so it falls through to the CSS var() fallback (Plus Jakarta) with no inline style.
const fontScript = `(function(){try{
  var raw=localStorage.getItem(${JSON.stringify(FONT_STORAGE_KEY)});
  var id=raw?JSON.parse(raw):null;
  var map=${JSON.stringify(fontCssValueById)};
  var v=id&&map[id];
  if(v){document.documentElement.style.setProperty("--app-font-sans",v);}
}catch(e){}})();`;

const sidebarScript = `(function(){try{
  var raw=localStorage.getItem(${JSON.stringify(SIDEBAR_COLLAPSED_STORAGE_KEY)});
  if(raw&&JSON.parse(raw)===true){
    document.documentElement.setAttribute(${JSON.stringify(SIDEBAR_COLLAPSED_ATTRIBUTE)},"");
  }
}catch(e){}})();`;

export const metadata: Metadata = {
  title: "FA KI Agent",
  description: "Simple self-hosted chat UI for OpenAI-compatible endpoints",
  appleWebApp: {
    title: "FA KI Agent",
    capable: true,
    statusBarStyle: "black-translucent",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="de"
      className="h-full antialiased"
      suppressHydrationWarning
    >
      <body className="h-full">
        <script dangerouslySetInnerHTML={{ __html: accentScript + fontScript + sidebarScript }} />
        {/* Server-rendered so the theme is applied before the UI bundle loads. */}
        <ThemeProvider>{children}</ThemeProvider>
      </body>
    </html>
  );
}
