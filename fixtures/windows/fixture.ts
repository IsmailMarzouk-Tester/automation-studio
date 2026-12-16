import { StudioError } from "../../packages/core/model.ts";
import { sampleApp } from "../../packages/engine-desktop/windows.ts";
import type { ConnectWindows, WindowsSession } from "../../packages/engine-desktop/windows.ts";

const controls: Record<string, [string, string]> = {
  window: ["Window", "Studio settings"], home: ["Pane", "Home"], settings: ["Button", "Settings"],
  about: ["Button", "About"], editor: ["Pane", "Preferences"], displayName: ["Edit", "Display name"],
  save: ["Button", "Save"], cancel: ["Button", "Cancel"], currentName: ["Text", "Current name"],
  details: ["Pane", "About"], version: ["Text", "Version"], back: ["Button", "Back"]
};
export function windowsFixture(baseUrl: string): ConnectWindows {
  return async target => {
    if (target.app !== sampleApp || !["https://studio-fixture.test/healthy", "https://studio-fixture.test/broken"].includes(baseUrl))
      throw new StudioError("blocked", "Windows demo playback requires a bundled sample profile.");
    let screen = "home";
    let saved = "Original";
    let edit = saved;
    let open = true;
    function children(id: string): string[] {
      if (!open) throw new Error("Session closed");
      if (id === "window") return [screen];
      if (id !== screen) return [];
      return screen === "home" ? ["settings", "about", "currentName"] : screen === "editor" ? ["displayName", "save", "cancel"] : ["version", "back"];
    }
    const ids = () => ["window", screen, ...children(screen)];
    const refs = (items: string[]) => items.map(id => ({ "element-6066-11e4-a52e-4f735466cecf": id }));
    const session: WindowsSession = {
      async findElements(using, value) {
        if (using === "xpath") return value === "/*" ? refs(["window"]) : [];
        return refs(ids().filter(id => (using === "accessibility id" ? id : controls[id][1]) === value));
      },
      async findElementsFromElement(id, _using, value) { return value === "./*" ? refs(children(id)) : []; },
      async getElementAttribute(id, key) { return key === "AutomationId" ? id : key === "Name" ? controls[id][1] : key === "IsPassword" ? "False" : null; },
      async getElementTagName(id) { return controls[id][0]; },
      async isElementDisplayed(id) { return ids().includes(id); },
      async getElementText(id) { return id === "currentName" ? saved : id === "version" ? "1.0" : controls[id][1]; },
      async elementClear(id) { if (id !== "displayName") throw new Error("Not editable"); edit = ""; },
      async elementSendKeys(id, text) { if (id !== "displayName") throw new Error("Not editable"); edit += text; },
      async elementClick(id) {
        if (id === "settings") { edit = saved; screen = "editor"; }
        else if (id === "about") screen = "details";
        else if (["save", "cancel", "back"].includes(id)) {
          if (id === "save" && baseUrl.endsWith("/healthy")) saved = edit;
          screen = "home";
        } else throw new Error("Not a button");
      },
      async deleteSession() { open = false; }
    };
    return session;
  };
}

