/**
 * Entry of natural's child page (window.html?w=<id>). The page has no preload: it asks the main window, which runs
 * in the same renderer process, to take it over.
 */
import { mountChild } from "./host";
import type { ExoChildHostGlobal } from "./manager";

const host = (window.opener as (Window & ExoChildHostGlobal) | null)?.__maginaliaExoHost;
const id = new URLSearchParams(window.location.search).get("w") ?? "";
const session = host?.attach(id, window) ?? null;

if (session === null) {
  const message = document.createElement("p");
  message.textContent = "このウィンドウはメインのウィンドウから開いてください。";
  document.body.append(message);
} else {
  mountChild(window, session);
}
