import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ArrowUp } from "lucide-react";
import type { Root, RootContent } from "mdast";
import { toString as markdownText } from "mdast-util-to-string";
import Image from "next/image";
import Markdown from "react-markdown";
import readingTime from "reading-time";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { Gallery } from "./gallery";
import { Reader } from "./reader";

const siteOrigin = process.env.NEXT_PUBLIC_SITE_URL || "https://geosgraph.org";
export const stories = [
  {
    slug: "christmas-netherlands",
    date: "2026-12-24",
    author: { ml: "അരുൺ ജിയോ തോമസ്", en: "Arun Geo Thomas" },
    portrait: "/christmas/pic-000.jpg",
    cover: "/christmas/pic-008.jpg",
    location: "Delft, Netherlands",
    credits: {
      "/christmas/pic-008.jpg": "Nitin P Prasad",
      "/christmas/pic-001.jpg": "Rahul Prasad",
      "/christmas/pic-002.jpg": "Rahul Prasad",
      "/christmas/pic-009.jpg": "Internet",
    } as Record<string, string>,
    locations: {
      "/christmas/pic-004.jpg": "Eindhoven",
      "/christmas/pic-005.jpg": "Eindhoven",
      "/christmas/pic-010.jpg": "Delft, Netherlands",
    } as Record<string, string>,
    category: "Travel & Culture",
    caption: {
      ml: "ഡെൽഫ്റ്റിലെ ഒരു തെരുവിലെ അലങ്കാരങ്ങൾ",
      en: "Christmas lights in a street in Delft",
    },
  },
];
export const languages = ["ml", "en"] as const;
export type Language = (typeof languages)[number];
type Story = (typeof stories)[number];
function file(story: Story, lang: Language) {
  return join(process.cwd(), "content", story.slug, `${lang}.md`);
}
export function editions(story: Story) {
  return languages.filter((lang) => existsSync(file(story, lang)));
}
export function read(story: Story, lang: Language) {
  const source = readFileSync(file(story, lang), "utf8");
  const [heading, deck, ...blocks] = unified()
    .use(remarkParse)
    .use(remarkGfm)
    .parse(source).children;
  const title = markdownText(heading);
  const subtitle = markdownText(deck);
  const body = source.slice(deck.position?.end.offset).trim();
  const sections = blocks
    .filter((node) => node.type === "heading" && node.depth === 2)
    .map((node) => markdownText(node));
  const minutes = Math.ceil(
    readingTime(blocks.map((node) => markdownText(node)).join(" "), {
      wordsPerMinute: lang === "ml" ? 135 : 210,
    }).minutes,
  );
  const path = `/${story.date.slice(0, 4)}/${story.slug}/${lang}`;
  const narration = [
    { type: "title", text: title },
    { type: "subtitle", text: subtitle },
    ...blocks.flatMap(narrationBlocks),
  ].filter((segment) => segment.text.trim());
  return {
    story,
    lang,
    title,
    subtitle,
    path,
    body,
    minutes,
    sections,
    narration,
  };
}
// Build narration directly from the markdown that renders the article.
function narrationBlocks(node: RootContent): { type: string; text: string }[] {
  const spoken = () =>
    markdownText(node, { includeImageAlt: false, includeHtml: false }).trim();
  if (node.type === "heading" && node.depth >= 2 && node.depth <= 3)
    return [{ type: "heading", text: spoken() }];
  if (node.type === "paragraph") return [{ type: "paragraph", text: spoken() }];
  if (node.type === "blockquote")
    return [{ type: "quotation", text: spoken() }];
  if (node.type === "list")
    return node.children.map((item) => ({
      type: "list-item",
      text: markdownText(item, {
        includeImageAlt: false,
        includeHtml: false,
      }).trim(),
    }));
  return [];
}
export function metadataFor({
  title,
  subtitle,
  path,
  story,
  lang,
}: ReturnType<typeof read>) {
  const url = (p: string) => new URL(p, siteOrigin).href;
  return {
    title: `${title} | geosgraph`,
    description: subtitle,
    authors: [{ name: story.author[lang] }],
    alternates: {
      canonical: url(path),
      languages: Object.fromEntries(
        editions(story).map((l) => [
          l,
          url(`/${story.date.slice(0, 4)}/${story.slug}/${l}`),
        ]),
      ),
    },
    openGraph: {
      type: "article" as const,
      title,
      description: subtitle,
      publishedTime: story.date,
      images: [url(story.cover)],
      url: url(path),
    },
  };
}
function sectionLinks() {
  return (tree: Root) => {
    let index = 0;
    // The cover is photo 1. Count gallery images in article order.
    let nextPhoto = 2;
    for (const block of tree.children) {
      if (block.type === "paragraph") {
        const items = block.children.filter(
          (item) => item.type !== "text" || item.value.trim(),
        );
        if (items.length && items.every((item) => item.type === "image")) {
          block.data = {
            ...block.data,
            hProperties: { "data-start": nextPhoto },
          };
          nextPhoto += items.length;
        }
      }
      if (block.type === "heading" && block.depth === 2) {
        block.data = { ...block.data, hProperties: { id: `part-${index++}` } };
      }
    }
  };
}
export function Article({
  story,
  lang,
  title,
  subtitle,
  path,
  body,
  minutes,
  sections,
}: ReturnType<typeof read>) {
  return (
    <Reader
      lang={lang}
      path={path}
      shareUrl={new URL(path, siteOrigin).href}
      available={editions(story)}
      sections={sections}
      intro={
        <>
          <div className="category" lang="en">
            {story.category}
          </div>
          <h1>{title}</h1>
          <p className="subtitle">{subtitle}</p>
        </>
      }
      byline={
        <>
          <Image
            className="portrait"
            src={story.portrait}
            width={46}
            height={46}
            alt=""
            unoptimized
          />
          <div>
            <strong>{story.author[lang]}</strong>
            <div className="meta" lang="en">
              <time dateTime={story.date}>
                {new Date(story.date).toLocaleDateString("en-GB", {
                  day: "numeric",
                  month: "short",
                  year: "numeric",
                  timeZone: "UTC",
                })}
              </time>{" "}
              · {minutes} min read
            </div>
          </div>
        </>
      }
    >
      <Gallery
        lang={lang}
        cover
        start={1}
        photos={[
          {
            src: story.cover,
            alt: story.caption[lang],
            caption: story.caption[lang],
            location: story.location,
            credit: story.credits?.[story.cover],
          },
        ]}
      />
      <div className="prose prose-stone dark:prose-invert">
        <Markdown
          remarkPlugins={[remarkGfm, sectionLinks]}
          components={{
            p({ node, children }) {
              const items =
                node?.children.filter(
                  (n) => n.type !== "text" || n.value.trim(),
                ) ?? [];
              const images = items
                .filter((n) => n.type === "element")
                .filter((n) => n.type === "element" && n.tagName === "img");
              if (!images.length || images.length !== items.length)
                return <p>{children}</p>;
              const start = Number(
                node?.properties["data-start"] ?? node?.properties.dataStart,
              );
              if (!start) return <p>{children}</p>;
              return (
                <Gallery
                  lang={lang}
                  start={start}
                  photos={images.map(({ properties }) => {
                    const src = String(properties.src);
                    return {
                      src,
                      alt: String(properties.alt ?? ""),
                      caption: String(properties.title ?? ""),
                      location: story.locations?.[src],
                      credit: story.credits?.[src],
                    };
                  })}
                />
              );
            },
            table({ children }) {
              return (
                <div className="table-scroll">
                  <table>{children}</table>
                </div>
              );
            },
          }}
        >
          {body}
        </Markdown>
      </div>
      <footer>
        <a href="/">geosgraph</a>
        <a href="#top" lang="en">
          Back to top <ArrowUp size={15} />
        </a>
      </footer>
    </Reader>
  );
}
