/** Broad, cosmetic file categories for the shelf's filter chips. Nothing is ever rejected: an
 *  unknown or extension-less file is simply "other" and still opens, copies and drags normally.
 *  Rust assigns a file's category (shelf.rs) and sends it with every entry; this file only names and
 *  orders them for the UI. */
export type Category =
  | "images" | "video" | "audio" | "docs" | "archives" | "code" | "apps" | "fonts" | "other";

export const CHIPS: { id: "all" | Category; label: string }[] = [
  { id: "all", label: "All" },
  { id: "images", label: "Images" },
  { id: "video", label: "Video" },
  { id: "audio", label: "Audio" },
  { id: "docs", label: "Docs" },
  { id: "archives", label: "Archives" },
  { id: "code", label: "Code" },
  { id: "apps", label: "Apps" },
  { id: "fonts", label: "Fonts" },
];

export const CATEGORY_LABEL: Record<Category, string> = {
  images: "Image",
  video: "Video",
  audio: "Audio",
  docs: "Document",
  archives: "Archive",
  code: "Code",
  apps: "App",
  fonts: "Font",
  other: "File",
};
