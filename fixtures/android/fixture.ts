import { elementKey } from "../../packages/engine-mobile/android.ts";
import type { ConnectAndroid } from "../../packages/engine-mobile/android.ts";
import { StudioError } from "../../packages/core/model.ts";

export function androidFixture(baseUrl: string): ConnectAndroid {
  return async target => {
    if (!["https://studio-fixture.test/healthy", "https://studio-fixture.test/broken"].includes(baseUrl) ||
        target.appPackage !== "test.studio.fixture" || target.udid !== "studio-fixture-android") {
      throw new StudioError("blocked", "Demo Android runs require the bundled fixture target.");
    }
    let page = "home";
    let saved = "Original";
    let field = saved;
    let status = "";
    let open = true;
    function visible() {
      if (!open) throw new Error("Session closed");
      return page === "home" ? ["profile", "login", "about"] :
        page === "profile" ? ["name", "save"] : page === "login" ? ["username", "submit", "status"] : ["version"];
    }
    return {
      async findElements(strategy, value) {
        if (strategy === "xpath") return visible().map(id => ({ [elementKey]: id }));
        const key = strategy === "id" && value.startsWith("test.studio.fixture:id/") ? value.slice("test.studio.fixture:id/".length) : value;
        return visible().includes(key) ? [{ [elementKey]: key }] : [];
      },
      async getElementAttribute(id, name) {
        if (!visible().includes(id)) return null;
        const resource = ["name", "username"].includes(id);
        if (name === "content-desc") return resource ? "" : id;
        if (name === "resource-id") return resource ? "test.studio.fixture:id/" + id : "";
        if (name === "password") return "false";
        return null;
      },
      async isElementDisplayed(id) { return visible().includes(id); },
      async elementClick(id) {
        if (!visible().includes(id)) throw new Error("Missing fixture element");
        if (page === "home") { page = id; field = saved; }
        else if (id === "save") { if (!baseUrl.endsWith("/broken")) saved = field; page = "home"; }
        else if (id === "submit") status = "Sign-in required";
      },
      async elementClear() { field = ""; },
      async elementSendKeys(_id, value) { field += value; },
      async getElementText(id) { return id === "version" ? "1.0" : id === "status" ? status : field; },
      async back() { page = "home"; },
      async deleteSession() { open = false; }
    };
  };
}
