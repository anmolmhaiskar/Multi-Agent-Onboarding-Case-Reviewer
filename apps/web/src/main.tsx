import { QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app.tsx";
import { casesQuery, infoQuery, queryClient } from "./lib/queries.ts";
import "./styles.css";

// Ask for the data before React draws anything, so both happen at the same time.
void queryClient.prefetchQuery(infoQuery);
if (["/", "/documents"].includes(location.pathname) || location.pathname.startsWith("/cases/")) void queryClient.prefetchQuery(casesQuery);

const root = document.getElementById("root");
if (!root) throw new Error("The page has no root element.");
createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
);
