import { t } from "./lib/i18n";
import "@fontsource-variable/archivo";
import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { applyUiZoom, readUiZoom } from "./lib/uiZoom";
import "./index.css";

applyUiZoom(readUiZoom());

const root = document.getElementById("root");
if (!root) throw new Error(t("No se encontró el elemento #root"));

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
