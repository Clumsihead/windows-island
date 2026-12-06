import React from "react";
import ReactDOM from "react-dom/client";
import "@fontsource/rubik/400.css";
import "@fontsource/rubik/500.css";
import "@fontsource/rubik/600.css";
import "./styles.css";
import "./themes.css";
import App from "./App";
import WallpaperReveal from "./WallpaperReveal";
import ShelfDrop from "./ShelfDrop";
import WhatsNew from "./WhatsNew";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { initAppearance } from "./appearance";

initAppearance(); // theme the island before the first paint

// The wallpaper animation, the shelf drop card and the What's new panel each run in their own
// window, which load this same page.
const label = (() => {
  try {
    return getCurrentWindow().label;
  } catch {
    return "";
  }
})();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {label === "wpreveal" ? (
      <WallpaperReveal />
    ) : label === "shelfdrop" ? (
      <ShelfDrop />
    ) : label === "whatsnew" ? (
      <WhatsNew />
    ) : (
      <App />
    )}
  </React.StrictMode>
);
