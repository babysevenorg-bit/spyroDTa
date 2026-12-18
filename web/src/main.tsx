import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { ErrorBoundary } from "./components/ErrorBoundary";
import * as Tooltip from "@radix-ui/react-tooltip";
import "./styles.css";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <Tooltip.Provider delayDuration={500} skipDelayDuration={300}>
        <App />
      </Tooltip.Provider>
    </ErrorBoundary>
  </React.StrictMode>,
);

(window as any).__spyroBootDone?.();
