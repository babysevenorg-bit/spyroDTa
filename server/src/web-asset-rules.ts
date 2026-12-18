export const WEB_ASSET_RULES = `# Zero-API Asset Pipeline (Required)
- Never use placeholder image URLs (placeholder.com, picsum, dummyimage, fake unsplash paths).
- Never hand-draw complex multi-path SVG illustrations. Use Lucide/Iconify for UI icons.
- Use keyless image search MCP (DuckDuckGo/Openverse/Wikimedia/visual image search) when available.
- Download selected images into project (public/images or public/assets), optimize/convert to .webp when practical, and reference local paths.
- Match orientation to layout: hero/cards=landscape, avatars=square/portrait, mobile panels=portrait.
- Use CSS/Tailwind gradients, mesh, noise, and patterns for decorative backgrounds when possible.
- Before finishing: verify every <img> loads (naturalWidth > 0), no 404s, good contrast/cropping/mobile layout. Replace broken assets.`;
