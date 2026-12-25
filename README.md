# Geosgraph

Run `npm ci` and `npm run dev` for local development. Run `npm run lint` and `npm run build:worker` before publishing. After Cloudflare login, use `npm run deploy` to publish the static export. Set NEXT_PUBLIC_SITE_URL to the permanent HTTPS origin at build time for absolute sharing metadata.

## Articles

The homepage shows the first story in app/stories.tsx. Each edition has a stable /articles/{slug}/{lang} URL. Add content/christmas-in-the-netherlands/en.md to enable English, then rebuild. Use a single # heading, a subtitle, and blank lines between paragraphs. Use ## for section titles. Follow each standalone Markdown image with a caption paragraph. The two photo groups are defined in app/stories.tsx. To add a new article, register its metadata and create a matching content folder with ml.md.

## Future advertising

No advertising or tracking scripts are loaded. The article renderer separates section headings from text and figures. A future placement can go between sections, with reserved height for each screen size to prevent layout shifts. Check language eligibility, privacy disclosures and consent requirements before enabling ads.
