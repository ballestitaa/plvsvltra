import { t } from "./lib/i18n";
import "@fontsource-variable/archivo";
import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { applyUiZoom, readUiZoom } from "./lib/uiZoom";
import "./index.css";

// La app de escritorio inyecta el token de la API; en cookie para que EventSource (sin cabeceras) también lo envíe.
const apiToken = (window as { __PLVSVLTRA_TOKEN__?: string }).__PLVSVLTRA_TOKEN__;
if (apiToken) document.cookie = `pv_token=${apiToken}; path=/; SameSite=Strict`;

applyUiZoom(readUiZoom());

const root = document.getElementById("root");
if (!root) throw new Error(t("No se encontró el elemento #root"));

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
