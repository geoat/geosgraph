# Geosgraph

Run `npm ci` and `npm run dev` for local development. Run `npm run lint` and `npm run build:worker` before publishing. After Cloudflare login, use `npm run deploy` to publish the static export. Set NEXT_PUBLIC_SITE_URL to the permanent HTTPS origin at build time for absolute sharing metadata.

## Articles

The homepage shows the first story in app/stories.tsx. Each edition has a stable /articles/{slug}/{lang} URL. Add content/christmas-in-the-netherlands/en.md to enable English, then rebuild. Use a single # heading, a subtitle, and blank lines between paragraphs. Use ## for section titles. Use a Markdown image title for a caption. Place two or three images on consecutive lines without a blank line for a gallery, with a separate title for each image. Alt text is the fallback caption. Numbers start at 1 for the cover and follow Markdown order. For verified places, use location for the cover and a locations map keyed by image path in app/stories.tsx. Omit unknown locations. To add a new article, register its metadata and create a matching content folder with ml.md.

## Future advertising

No advertising or tracking scripts are loaded. The article renderer separates section headings from text and figures. A future placement can go between sections, with reserved height for each screen size to prevent layout shifts. Check language eligibility, privacy disclosures and consent requirements before enabling ads.

## Reading theme

[Tailwind Typography](https://github.com/tailwindlabs/tailwindcss-typography) provides the Stone prose theme and its dark variant. Local styles adjust the Malayalam line height, fonts and galleries. Articles use react-markdown with remark-gfm, including tables, footnotes and task lists. Reading time uses reading-time with estimates of 135 Malayalam or 210 English words per minute.
