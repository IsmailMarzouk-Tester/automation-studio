function html(title: string, content: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body><main>${content}</main></body></html>`;
}

function profilePage(version: string, base: string) {
  const inputId = version === "restyled" ? "restyled-display-name" : "display-name";
  const saveResponse = version === "wrong-status" ? "Queued" : "Saved";
  return html("Profile settings", `<h1>Profile settings</h1>
<nav><a href="${base}/login">Sign in</a> <a href="${base}/controls">Controls</a></nav>
<form><label for="${inputId}">Display name</label>
<input id="${inputId}" name="display-name" required>
<button type="submit"${version === "save-disabled" ? " disabled" : ""}>Save</button>
<p data-testid="save-status" role="status"></p></form></main>
<script>
const form = document.querySelector('form');
const field = form.elements.namedItem('display-name');
const key = 'display-name:' + location.pathname;
field.value = sessionStorage.getItem(key) ?? 'Original';
form.addEventListener('submit', event => {
  event.preventDefault();
  if (${version !== "broken"}) sessionStorage.setItem(key, field.value);
  document.querySelector('[role=status]').textContent = '${saveResponse}';
});
</script>`);
}

function signInPage(base: string) {
  return html("Sign in", `<h1>Sign in</h1>
<form><label>Username <input name="user"></label>
<label>Password <input name="password" type="password"></label>
<button type="submit">Continue</button>
<p data-testid="login-error" role="alert" hidden>Invalid sign-in</p></form>
<script>
const form = document.querySelector('form');
form.addEventListener('submit', event => {
  event.preventDefault();
  if (form.elements.user.value === 'Studio QA' && form.elements.password.value === 'demo-only') {
    sessionStorage.setItem('signed-in', '1');
    location.href = '${base}/dashboard';
  } else {
    form.querySelector('[role=alert]').hidden = false;
  }
});
</script>`);
}

function dashboardPage(base: string) {
  return html("Dashboard", `<h1 data-testid="welcome" hidden>Welcome, Studio QA</h1>
<p id="signed-out">Sign-in required</p><a href="${base}/">Profile</a>
<script>
if (sessionStorage.getItem('signed-in') === '1') {
  document.querySelector('[data-testid=welcome]').hidden = false;
  document.querySelector('#signed-out').hidden = true;
}
</script>`);
}

function controlsPage(base: string) {
  return html("Controls", `<h1>Controls</h1>
<label>Note <input name="note" value="Original"></label>
<label>Locked note <input disabled value="Locked"></label>
<label>Topics <select name="topics" multiple><option value="web">Web</option><option value="api">API</option></select></label>
<label><input type="checkbox" name="subscribe"> Subscribe</label>
<label>Attachment <input type="file" name="attachment"></label>
<output data-testid="filename"></output>
<button data-testid="action" type="button">Do something</button>
<p data-testid="action-result">Idle</p>
<a href="${base}/controls/popup" target="_blank">Open details</a>
<iframe data-testid="details-frame" title="Details" src="${base}/controls/frame"></iframe>
<script>
const action = document.querySelector('[data-testid=action]');
const result = document.querySelector('[data-testid=action-result]');
action.addEventListener('dblclick', () => result.textContent = 'Double click');
action.addEventListener('contextmenu', event => {
  event.preventDefault();
  result.textContent = 'Right click';
});
document.querySelector('input[type=file]').addEventListener('change', event => {
  document.querySelector('output').textContent = event.target.files[0]?.name ?? '';
});
</script>`);
}

export function fixtureResponse(address: string): { status: number; contentType: string; body: string } {
  const [, version, ...parts] = new URL(address).pathname.replace(/\/$/, "").split("/");
  const missing = { status: 404, contentType: "text/plain", body: "Unknown demo page" };
  if (!["healthy", "broken", "restyled", "wrong-status", "save-disabled"].includes(version)) return missing;
  const base = "/" + version;
  const file = parts.join("/");
  const pages: Record<string, () => string> = {
    "": () => profilePage(version, base),
    login: () => signInPage(base),
    dashboard: () => dashboardPage(base),
    controls: () => controlsPage(base),
    "controls/frame": () => html("Embedded details", '<h1 data-testid="frame-heading">Embedded details</h1>'),
    "controls/popup": () => html("Details window", '<h1 data-testid="popup-heading">Details window</h1>'),
    ambiguous: () => html("Ambiguous controls", "<button>Save</button><button>Save</button>")
  };
  if (!Object.hasOwn(pages, file)) return missing;
  return { status: 200, contentType: "text/html; charset=utf-8", body: pages[file]() };
}
