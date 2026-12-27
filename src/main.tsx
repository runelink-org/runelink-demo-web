import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Toaster } from "sonner";

import "./index.css";
import { App } from "./App.tsx";
import { TooltipProvider } from "@/components/ui/tooltip";
import { HostTransportDialog } from "@/components/HostTransportDialog";
import { AppAtomRegistryProvider } from "@/lib/atom-registry";
import { initializeCollapsedCategories } from "@/lib/collapsed-categories";
import { handleFileDrops } from "@/lib/file-input";
import { initializeHourCycle } from "@/lib/hour-cycle";
import { copyMarkdown } from "@/lib/markdown-copy";
import { initializeMessageSound } from "@/lib/message-sound";
import { initializeThemeStore } from "@/lib/theme";
import { trackVisualViewport } from "@/lib/visual-viewport";

handleFileDrops();
initializeThemeStore();
initializeHourCycle();
initializeMessageSound();
initializeCollapsedCategories();
trackVisualViewport();
document.addEventListener("copy", copyMarkdown);

// Clears the page headers, which are all 69px tall
const toastOffset = { top: 77 };

const root = document.querySelector("#root");
if (root === null) throw new Error("Runelink requires a root element");
createRoot(root).render(
  <StrictMode>
    <AppAtomRegistryProvider>
      <TooltipProvider>
        <App />
        <HostTransportDialog />
      </TooltipProvider>
      <Toaster
        position="top-right"
        offset={toastOffset}
        mobileOffset={toastOffset}
      />
    </AppAtomRegistryProvider>
  </StrictMode>
);
