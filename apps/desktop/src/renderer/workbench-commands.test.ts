// 仕様: WBN-07
import { describe, expect, it } from "vitest";
import { CommandRegistry } from "./command-registry";
import { DEFAULT_LAYOUT, WorkbenchCore, type LayoutStore } from "./workbench-core";
import { registerWorkbenchCommands } from "./workbench-commands";

const store: LayoutStore = { load: () => DEFAULT_LAYOUT, save: () => undefined };

/** The layout belongs to the classic screen: its commands run only while that one shows. */
const classic = { "screen.classic": true };

describe("Workbench command registration", () => {
  it("gives layout and view controls stable command IDs that dispatch to one Workbench implementation", async () => {
    const workbench = new WorkbenchCore(store);
    workbench.registerView({ id: "workspace", title: "Project", defaultRegion: "primary-sidebar" });
    workbench.registerView({ id: "properties", title: "Properties", defaultRegion: "secondary-sidebar" });
    const commands = new CommandRegistry();
    registerWorkbenchCommands(commands, workbench, [...workbench.getViews("primary-sidebar"), ...workbench.getViews("secondary-sidebar")]);

    expect(commands.get("maginalia.view.togglePrimarySidebar")).toMatchObject({
      category: "View",
      description: "Show or hide the Project sidebar."
    });
    expect(commands.get("maginalia.view.show.workspace")?.title).toBe("Show Project");
    expect(commands.get("maginalia.view.show.properties")?.title).toBe("Show Properties");
    await commands.execute("maginalia.view.togglePrimarySidebar", classic);
    expect(workbench.getState().primarySidebarVisible).toBe(false);
    await commands.execute("maginalia.view.show.workspace", classic);
    expect(workbench.getState()).toMatchObject({ activePrimaryView: "workspace", primarySidebarVisible: true });
    await commands.execute("maginalia.view.show.properties", classic);
    expect(workbench.getState()).toMatchObject({ activeSecondaryView: "properties", secondarySidebarVisible: true });
  });

  it("offers none of them while another screen shows", async () => {
    const workbench = new WorkbenchCore(store);
    workbench.registerView({ id: "workspace", title: "Project", defaultRegion: "primary-sidebar" });
    const commands = new CommandRegistry();
    registerWorkbenchCommands(commands, workbench, workbench.getViews("primary-sidebar"));
    expect(commands.list({ "screen.classic": false })).toEqual([]);
    // The natural access map relies on this for the whole file.
    expect(commands.list({}, true).every((command) => command.when === "screen.classic")).toBe(true);
    expect(await commands.execute("maginalia.view.show.workspace", {})).toEqual({ kind: "disabled" });
  });
});
