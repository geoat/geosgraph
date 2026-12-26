"use client";
import { Camera, ChevronLeft, ChevronRight, MapPin, X } from "lucide-react";
import Image from "next/image";
import { useRef, useState } from "react";

import type { Language } from "./stories";

type Photo = {
  credit?: string;
  src: string;
  alt: string;
  caption: string;
  location?: string;
};
function Caption({ photo, lang }: { photo: Photo; lang: Language }) {
  return (
    <span>
      {photo.caption || photo.alt}
      {photo.credit && (
        <span className="photo-credit">
          <Camera aria-hidden="true" size={15} />
          <span>
            {lang === "ml" ? "കടപ്പാട്" : "Photo courtesy"}:{" "}
            <strong lang="en">{photo.credit}</strong>
          </span>
        </span>
      )}
    </span>
  );
}
function Place({ name }: { name?: string }) {
  return name ? (
    <span className="place" lang="en">
      <MapPin size={14} />
      {name}
    </span>
  ) : null;
}
export function Gallery({
  lang,
  photos,
  start,
  cover = false,
}: {
  lang: Language;
  photos: Photo[];
  start: number;
  cover?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [active, setActive] = useState(0);
  const current = photos[active];
  const count = photos.length;
  function move(step: number) {
    setActive((i) => (i + step + count) % count);
  }
  function show(i: number) {
    setActive(i);
    dialog.current?.showModal();
  }
  return (
    <figure className={cover ? "gallery hero" : "gallery not-prose"}>
      <div className={`photos group${count}`}>
        {photos.map((photo, i) => (
          <button
            type="button"
            className="shot"
            key={photo.src}
            onClick={() => show(i)}
            aria-haspopup="dialog"
            aria-label={`${start + i}. ${photo.alt}`}
          >
            <Image
              src={photo.src}
              alt={photo.alt}
              width={cover ? 1600 : 800}
              height={cover ? 900 : 500}
              unoptimized
              preload={cover}
            />
            <span className="num">{start + i}</span>
            <Place name={photo.location} />
          </button>
        ))}
      </div>
      <figcaption>
        {photos.map((photo, i) => (
          <span className="legend" key={photo.src}>
            <span className="num">{start + i}</span>
            <Caption photo={photo} lang={lang} />
          </span>
        ))}
      </figcaption>
      <dialog
        ref={dialog}
        className="viewer"
        aria-label={current.alt}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft") move(-1);
          if (e.key === "ArrowRight") move(1);
        }}
      >
        <div className="toolbar">
          {count > 1 && (
            <>
              <button
                type="button"
                aria-label="Previous photo"
                onClick={() => move(-1)}
              >
                <ChevronLeft />
              </button>
              <span>
                {active + 1} / {count}
              </span>
              <button
                type="button"
                aria-label="Next photo"
                onClick={() => move(1)}
              >
                <ChevronRight />
              </button>
            </>
          )}
          <button
            type="button"
            aria-label="Close photo"
            onClick={() => dialog.current?.close()}
          >
            <X />
          </button>
        </div>
        <div aria-live="polite">
          <Image
            unoptimized
            loading="lazy"
            src={current.src}
            alt={current.alt}
            width={1600}
            height={900}
          />
          <span className="legend">
            <span className="num">{start + active}</span>
            <Caption photo={current} lang={lang} />
          </span>
          <Place name={current.location} />
        </div>
      </dialog>
    </figure>
  );
}
