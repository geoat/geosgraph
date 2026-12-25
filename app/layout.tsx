import "@fontsource-variable/newsreader";
import "@fontsource-variable/noto-sans-malayalam";
import "@fontsource-variable/noto-serif-malayalam";
import "./globals.css";

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="ml">
      <body>{children}</body>
    </html>
  );
}
