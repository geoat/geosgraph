"use client";
import { Copy, List, Minus, Moon, Plus, Share2, Sun, X } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Listen } from "./listen";
import type { Language } from "./stories";
import { useReads } from "./use-reads";

const names = { ml: "മലയാളം", en: "English" };
export function Reader({
  lang,
  path,
  shareUrl: url,
  sections,
  available,
  intro,
  byline,
  children,
}: {
  lang: Language;
  path: string;
  shareUrl: string;
  sections: string[];
  available: Language[];
  intro: ReactNode;
  byline: ReactNode;
  children: ReactNode;
}) {
  useReads(path);
  const [dark, setDark] = useState(false);
  const [size, setSize] = useState(0);
  const [panel, setPanel] = useState("");
  const [copied, setCopied] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    try {
      setDark(localStorage.theme === "dark");
      setSize(Number(localStorage.textSize) || 0);
    } catch {}
  }, []);
  function open(name: string) {
    setPanel(name);
    setCopied(false);
    dialog.current?.showModal();
  }
  function resize(n: number) {
    setSize(n);
    try {
      localStorage.textSize = String(n);
    } catch {}
  }
  async function share() {
    if (navigator.share) {
      try {
        await navigator.share({ title: document.title, url });
        return;
      } catch (e) {
        if (e instanceof Error && e.name === "AbortError") return;
      }
    }
    open("Share article");
  }
  return (
    <div
      id="top"
      className={dark ? "dark" : ""}
      lang={lang}
      style={{ "--adjust": `${size}px` } as React.CSSProperties}
    >
      <header>
        <nav lang="en">
          <a className="brand" href="/">
            geosgraph
          </a>
          <div className="languages">
            {(["ml", "en"] as const).map((l) =>
              l === lang ? (
                <span key={l} lang={l} aria-current="page">
                  {names[l]}
                </span>
              ) : available.includes(l) ? (
                <a key={l} href={path.slice(0, -2) + l} lang={l}>
                  {names[l]}
                </a>
              ) : (
                <button
                  key={l}
                  type="button"
                  onClick={() => open("English translation")}
                >
                  {names[l]}
                </button>
              ),
            )}
          </div>
          <button
            className="theme"
            type="button"
            aria-label={dark ? "Light mode" : "Dark mode"}
            onClick={() => {
              setDark(!dark);
              try {
                localStorage.theme = dark ? "light" : "dark";
              } catch {}
            }}
          >
            {dark ? <Sun /> : <Moon />}
          </button>
        </nav>
      </header>
      <main>
        <article>
          <Listen key={path} path={path} lang={lang}>
            {(listenButton) => (
              <div className="heading">
                {intro}
                <div className="row">
                  <div className="author">{byline}</div>
                  <div className="tools" lang="en">
                    <button
                      type="button"
                      title="Contents"
                      aria-label="Contents"
                      onClick={() => open("Contents")}
                    >
                      <List />
                    </button>
                    {listenButton}
                    <button
                      type="button"
                      className="text-size"
                      title="Text size"
                      aria-label="Text size"
                      onClick={() => open("Text size")}
                    >
                      Aa
                    </button>
                    <button
                      type="button"
                      aria-label="Share article"
                      title="Share article"
                      onClick={share}
                    >
                      <Share2 />
                    </button>
                  </div>
                </div>
              </div>
            )}
          </Listen>
          {children}
        </article>
      </main>
      <dialog lang="en" ref={dialog} aria-labelledby="modal-title">
        <div className="row">
          <h3 id="modal-title">{panel}</h3>
          <button
            type="button"
            aria-label="Close"
            onClick={() => dialog.current?.close()}
          >
            <X />
          </button>
        </div>
        {panel === "English translation" && (
          <p>
            The English edition of this article is coming soon. You can read it
            in Malayalam now.
          </p>
        )}
        {panel === "Contents" &&
          sections.map((s, i) => (
            <a
              lang={lang}
              key={s}
              href={`#part-${i}`}
              onClick={() => dialog.current?.close()}
            >
              {s}
            </a>
          ))}
        {panel === "Text size" && (
          <>
            <p lang={lang} className="sample">
              {sections[0]}
            </p>
            <div className="row">
              <button
                type="button"
                aria-label="Decrease size"
                disabled={size <= -2}
                onClick={() => resize(size - 2)}
              >
                <Minus />
              </button>
              <button type="button" onClick={() => resize(0)}>
                Reset
              </button>
              <button
                type="button"
                aria-label="Increase size"
                disabled={size >= 8}
                onClick={() => resize(size + 2)}
              >
                <Plus />
              </button>
            </div>
          </>
        )}
        {panel === "Share article" && (
          <>
            <input
              aria-label="Article link"
              readOnly
              value={url}
              onFocus={(e) => e.target.select()}
            />
            <button
              className="copy"
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(url);
                  setCopied(true);
                } catch {
                  dialog.current?.querySelector("input")?.select();
                }
              }}
            >
              <Copy />
              {copied ? "Copied" : "Copy link"}
            </button>
          </>
        )}
      </dialog>
    </div>
  );
}
