import React from "react";
import ReactDOM from "react-dom/client";
import "@fontsource/source-code-pro/400.css";
import "@fontsource/source-code-pro/500.css";
import "@fontsource/source-code-pro/600.css";
import "@fontsource/source-code-pro/700.css";
import "@xterm/xterm/css/xterm.css";
import "./tailwind.css";
import { initKodaTheme } from "../../../core/ui/theme";
import "../../../core/ui/themes.css";
import "./styles.css";
import App from "./App";
import { I18nProvider } from "./i18n";

initKodaTheme();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <I18nProvider>
      <App />
    </I18nProvider>
  </React.StrictMode>,
);
