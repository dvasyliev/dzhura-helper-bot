import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app";
import { followSystemTheme } from "./shared/theme";
import "./index.css";

followSystemTheme();

const root = document.getElementById("root");
if (!root) throw new Error("index.html has no #root");

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
