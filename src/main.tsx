import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { FloatingLyricsWindow } from "./components/FloatingLyricsWindow";
import "./styles/app.css";

const isFloatingLyrics =
  typeof window !== "undefined" &&
  new URLSearchParams(window.location.search).get("window") === "floating-lyrics";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    {isFloatingLyrics ? <FloatingLyricsWindow /> : <App />}
  </React.StrictMode>
);
