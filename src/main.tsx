import React from "react";
import ReactDOM from "react-dom/client";
import "@fontsource/rubik/400.css";
import "@fontsource/rubik/500.css";
import "@fontsource/rubik/600.css";
import "./styles.css";
import App from "./App";
import WallpaperReveal from "./WallpaperReveal";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { initAppearance } from "./appearance";

initAppearance(); // theme the island before the first paint

// The wallpaper animation runs in its own full-screen window, which loads this same page.
const isReveal = (() => {
  try {
    return getCurrentWindow().label === "wpreveal";
  } catch {
    return false;
  }
})();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>{isReveal ? <WallpaperReveal /> : <App />}</React.StrictMode>
);
