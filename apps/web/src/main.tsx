import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import OpenHdlDesignerApp from "./components/OpenHdlDesignerApp";
import { installSelects } from "./selectList";
import "./styles/app.css";
import "@xyflow/react/dist/style.css";

installSelects();

const rootElement = document.getElementById("root");

if (!rootElement) {
  throw new Error("Missing #root container for OpenHDL Designer.");
}

createRoot(rootElement).render(
  <StrictMode>
    <OpenHdlDesignerApp />
  </StrictMode>,
);
