# Automation Studio

A local test authoring and execution project. The test source is TypeScript. Browser objects, API requests and environment profiles use JSON. The CLI runs browser, API and mixed tests against a disposable profile fixture.

## أول تجربة بعد فك الضغط

من داخل فولدر `automation-studio`، افتح PowerShell وشغّل الأمرين دول باستخدام Node.js 24 أو أحدث. اختبار الـAPI التجريبي بيشتغل من غير تثبيت متصفح أو حزم المشروع.

```powershell
node packages/cli/cli.ts run --demo --profile healthy --test "fixtures/profile/Test Cases/API/Record Lifecycle.ts"
node packages/cli/cli.ts run --demo --profile broken --test "fixtures/profile/Test Cases/API/Record Lifecycle.ts"
```

التشغيل الأول ينجح. في التاني، راجع خطوة `verifyJsonValue`. القيمة المتوقعة `Studio QA` واللي رجعت `Original`. خطوات حذف سجل التجربة بتشتغل بعد الفشل. هتلاقي `report.html` جنب ملف النتيجة اللي ظهر مساره في PowerShell.

من نفس الفولدر شغّل `node --run test:portable` عشان تختبر المحرك والتقارير والمشاريع التجريبية المحلية. بعد فك الضغط تقدر تفتح `Reports/History/studio-history.html` مباشرة من غير تثبيت. تقرير **Retry diagnosis** بيوريك خطوة فشلت أول مرة ونجحت في الإعادة. في تشغيل **broken** فيه كمان عيب حفظ استمر بعد الإعادة. رابط الفشل أعلى التقرير بياخدك لآخر محاولة فاشلة في حفظ الاسم.

## فحص الجاهزية قبل أول تشغيل

افتح المشروع، اختار الـProfile، واضغط **Check readiness** من لوحة **Run test**. اختار المنصة واضغط **Run checks**. النتيجة بتعرض حالة كل فحص وسببه. مع الويب، التول بيفتح المتصفح المختار ويقفله ويسجل إصداره. مع Android أو Windows الحقيقي، بيفحص وجود WebdriverIO وحالة خادم Appium من غير ما يفتح التطبيق. تشغيل سيناريو على الجهاز هو اللي يثبت إن التطبيق والـdriver شغالين مع بعض.

من سطر الأوامر تقدر تستخدم نفس الفحص:

```powershell
node packages/cli/cli.ts doctor --project fixtures/windows/project.studio.json --profile healthy --target windows --demo --json
node packages/cli/cli.ts doctor --project fixtures/profile/project.studio.json --profile healthy --target api --demo --check-url
```

في مشروع ويب أو API حقيقي، اختيار فحص العنوان بيبعت طلب `HEAD` واحد لعنوان الـProfile من غير بيانات دخول أو تتبّع تحويلات. لو التطبيق رجّع 401 أو 405 هتشوف الرقم نفسه. حالة `skipped` معناها إن الفحص ده ما اتنفّذش. رمز الخروج 0 لنجاح الفحوصات المختارة، 2 لاختيار أو إعداد غير صالح، و3 لعائق في البيئة. الأمر بيشتغل من غير إنشاء تقرير تشغيل تست.

## حفظ شغلك ومراجعته مع زميل

افتح مشروع التست من **Open project**، واحفظ تعديلات المحرر. افتح **Version control** من شجرة المشروع. ملفات التست نفسها في `Test Cases` بصيغة TypeScript. إعدادات البيئات في `Profiles` وعناصر الشاشة في `Object Repository`. المشاريع الجديدة بتستبعد التقارير من Git تلقائيًا.

1. لو المشروع جديد ومستقل، اختار **Initialize repository**. استخدم اسم وإيميل Git اللي فريقك بيستخدمهم. لو المشروع موجود داخل مستودع أكبر، Studio بيوضح إن إدارة المستودع من الواجهة محتاجة فتح المشروع عند جذر المستودع.
2. علّم على الملفات اللي عايز تدخلها في النسخة، واختار **Stage selected**. عمود **Staged** بيبين اللي هيدخل في الـcommit. عمود **Working tree** بيبين أي تعديل لسه على جهازك. اكتب وصف التغيير واضغط **Commit staged files**. الرقم على الزر هو عدد الملفات المجهزة كلها.
3. الـcommit بيتحفظ على جهازك. لمشاركته استخدم طريقة الـpush المعتمدة عند فريقك. لو فرع زميلك متوصل بالـupstream وشغله المحلي محفوظ والـworking tree نظيف، يقدر يضغط **Pull updates**. Studio بيحدّث ملفات المشروع وقائمة التستات. لو الفرعين فيهم تعديلات متعارضة، الفريق بيراجعها في Git.

للتحقق من تكامل Git في نسخ مشاريع تجريبية محلية، شغّل `node --run test:git` بعد تثبيت Git.

## التحقق من نوع القيمة في الـAPI

في **Manual → Add step → Web services** اختار **Verify Json Value**. اكتب مسار الحقل وحدّد **Expected value type**. مثلًا، لو الرد فيه `"active": false`، اختار **Boolean** والقيمة **False**. ولو عقد الـAPI بيقول إن الحقل نصّي، اختار **Text** واكتب `false`. اختيار **Null** بيتحقق إن الحقل موجود وقيمته `null`. النوع والقيمة بيتحفظوا في ملف الـTypeScript، وبيظهر الفارق في التقرير لو الرد اختلف.

في قالب Azure اختار `fixtureTest=api-only` لتشغيل رحلة إنشاء سجل وقراءته وحذفه. في `healthy` المتوقع exit 0، وفي `broken` المتوقع exit 1 عند التحقق من الاسم. المسار بيحتاج Node فقط وبيولّد HTML وJSON وJUnit.

## First Windows desktop test

In Studio, open **Windows sample**, select **Save display name** and run it with the **healthy** profile. Repeat with **broken**. The sample runs inside Studio. Only the broken save journey should fail, with expected `Team QA` and actual `Original`. **Cancel changes** and **About and back** should pass on both profiles.

To add a test object, open **Windows Object Spy**, select **Button settings** and click **Click selected control**. Select **Edit displayName**, give it a new repository ID such as `preferences/name`, and click **Save object**. In **Manual → Add step → Windows desktop**, choose the saved object. Script view stores the same steps as TypeScript. The four commands are `windows.click`, `windows.setText`, `windows.verifyVisible` and `windows.verifyText`.

The CLI can inspect the initial tree or run all three journeys without a browser, Electron or Appium installed:

```powershell
node packages/cli/cli.ts windows-spy --project fixtures/windows/project.studio.json --profile healthy --demo
node packages/cli/cli.ts suite --project fixtures/windows/project.studio.json --suite "Windows settings.json" --profile healthy --demo --output runs/windows
node packages/cli/cli.ts suite --project fixtures/windows/project.studio.json --suite "Windows settings.json" --profile broken --demo --output runs/windows
node packages/cli/cli.ts history --output runs/windows
```

CI fixture mode `windows-sample` runs the simulated suite. A passing build returns 0 and the deliberately broken build returns 1. The HTML report and JSON identify the simulated Windows target. For real acceptance, use a designated Windows test desktop with the workspace dependencies, an Appium 2-compatible Windows driver and WinAppDriver. Driver major version 5 requires Appium 3. Check the driver version on that desktop before running. [Appium Windows driver documentation](https://github.com/appium/appium-windows-driver)

The repository includes the native WPF fixture in `fixtures/windows/native-app`. With the .NET 8 SDK on Windows, publish both variants to separate project directories:

```powershell
dotnet publish fixtures/windows/native-app/StudioSettings.csproj -c Release -o runs/windows-app/healthy
dotnet publish fixtures/windows/native-app/StudioSettings.csproj -c Release -p:SimulateLostWrite=true -o runs/windows-app/broken
```

On Windows with the .NET SDK and local .NET 8 Windows Desktop targeting packs installed, run `./test/windows-native-fixture.ps1` in PowerShell. It builds both fixture variants from source and exercises their WPF controls without opening a visible window. The checker sends the routed click event to each distinct button and uses the text field's Automation value provider. It exits successfully only if all three healthy comparisons pass and the broken variant exhibits its one expected lost write. Each invocation saves both JSON results to a new folder under `runs`. The checked examples are in `Reports/Native-Windows`. Appium session creation, operating-system input and the Studio Spy still need a separate end-to-end run.

Use **Open project** to open `fixtures/windows` for real playback. Create profiles such as `device-healthy` and `device-broken`. Set the required base URL (for this desktop-only project, use `https://studio-fixture.test`), enable **Use Windows application**, set the Appium server URL, and supply the absolute path to each published `StudioSettings.exe` on the Windows driver host. Run each suite with its device profile, omit `--demo` and use one worker on that desktop. The real-device acceptance gate requires the same three outcomes and the same failed comparison as the sample, plus a Spy selection saved and replayed from the native app.

## Run the sample

### Review test history

In Studio, open the project and select **Run history**. The dashboard opens in the default browser. The CLI can generate the same page for a report folder, including copied CI artifacts. Run the command again after adding reports.

```powershell
node packages/cli/cli.ts history --output runs
```

Open the generated `studio-history.html`. It links to individual saved reports and works offline. To share a dashboard with working links, keep its run folders alongside it. The release example is in `Reports/History/studio-history.html`.

The dashboard counts a flaky case when its suite recorded a failed attempt followed by a passing retry. Separate runs retain their separate verdicts. A later pass updates the latest outcome for the same case, project name, profile, target and data row. Keep independent projects in separate output folders when their names coincide or when combining reports created before project names were recorded. Excel rows use the original workbook, sheet and physical row number. Blocked cases with no attempts, listener events and excluded drafts add zero executed cases. Historical reports without timestamps use the JSON file's modification time. An unreadable report is listed by folder ID. The page shows the 50 most recent runs, the last 14 active UTC dates and up to 100 cases with a failed or flaky outcome.

### Use a team's plugin keyword

The sample project `fixtures/plugin` includes a version-1 plugin and one test that uses it. Run it against both simulated builds.

```powershell
node packages/cli/cli.ts run --demo --project fixtures/plugin/project.studio.json --test "fixtures/plugin/Test Cases/Save with plugin.ts" --profile healthy
node packages/cli/cli.ts run --demo --project fixtures/plugin/project.studio.json --test "fixtures/plugin/Test Cases/Save with plugin.ts" --profile broken
```

The test calls `account-checks/verify-saved-name` with the name `Team QA`. The plugin saves that value and reopens the profile to verify it. The broken build reopens with `Original`. The report identifies the keyword and its inner assertion.

To provide a plugin, put its trusted TypeScript source and `plugin.json` under `Plugins/<id>/`, then add the ID to the `plugins` array in `project.studio.json`. Commit both manifests and the source with the project. The plugin manifest maps public names to sibling TypeScript modules.

```json
{"apiVersion": 1, "id": "account-checks", "keywords": {"verify-saved-name": "verify-saved-name.ts"}}
```

Each module exports a default function with the same context and scalar inputs as a project keyword. Studio lists its enabled exports under **Add step → Project keywords**. A script calls `await studio.callKeyword("account-checks/verify-saved-name", { name: "Team QA" })`. Reopen the project to refresh the editor after changing plugin declarations. Plugins run as trusted project code when invoked.

### Verify changing text and HTML attributes

In Manual, use **Verify Text Contains** on a changing status message and **Verify Text Not Contains** when a particular error must disappear. Enter the object ID and the exact, case-sensitive fragment. Both commands wait for the condition until the profile's element timeout. The report retains the full observed text.

**Verify Element Has Attribute** and **Verify Element Not Has Attribute** check for an attribute on the selected element. For example, an input with an empty `disabled` attribute still has that attribute. The selected element must exist for either check. The TypeScript equivalents are `verifyTextContains`, `verifyTextNotContains`, `verifyElementHasAttribute` and `verifyElementNotHasAttribute`.

### Install the web workspace

From the project directory, use Node.js 24 or later and install the dependencies in this folder.

```powershell
pnpm install --ignore-scripts
pnpm exec playwright install chromium
pnpm build
pnpm test
pnpm test:browser
pnpm demo
```

Use `pnpm demo chrome` to run the demo with Chrome when it is already installed. Demo mode fulfills requests inside the browser with synthetic pages. The healthy case passes. The broken case says “Saved” while deliberately discarding the value and therefore fails after reload. Each run writes its own directory under `runs/`.

On a development host with no package access, `npm run test:offline` runs the configuration checks using Node's test runner. The normal unit test command uses Vitest.

On a provisioned workstation, `pnpm verify` runs the type check, Vitest, integration suites, the red/green CLI demo and the Electron window tests. `npm run verify:runtime` runs the Node unit and integration suites plus the CLI demo with the selected browser. Set `STUDIO_TEST_BROWSER=chrome` to select an installed Chrome. Each command exits on the first failing test command.

The browser suite exercises five independent cases in `fixtures/profile/Test Cases/` and the deliberately broken save. It also checks ambiguous elements, upload boundaries, secret redaction, run timeouts and cancellation. To use an installed branded browser, set `STUDIO_TEST_BROWSER` for that test process, for example to `chrome` in the command shell.

`pnpm test:studio` exercises the Studio editing and save APIs independently of the desktop window. The APIs retain the TypeScript source as the original and apply Manual-view changes to the supported source ranges.

## Desktop Studio

After installing the workspace dependencies and a Playwright browser, launch the Electron window with `pnpm studio:desktop`. Choose **Open sample** to exercise the synthetic site. The project explorer opens a TypeScript test, **Manual** edits supported steps, and **Script** shows Monaco. Save before running to bind the report to the exact on-disk revision. Use the `broken` profile to see the deliberately failed comparison.

To start with your own application, choose **New project**, supply its base URL and pick a parent folder. Studio creates a new directory with a default profile. Enter a test name in the explorer and choose **New test**. Use **Add step** in Manual to add `openBrowser` with path `/` and `verifyTitle` with the expected title. Save, select the profile and browser, then run. The CLI accepts the same project manifest and saved file. New cases and recordings share portable TypeScript declarations under **Include/studio**.

In **Profiles**, edit the URL, deadlines and named text, number or boolean variables. In **Object repository**, create an object ID and set its primary locator and alternatives. **Count matches** opens the preview path in the selected profile and browser and returns a count for each locator. **Where used** lists direct literal references in TypeScript cases and project keywords, with line numbers. Object IDs are suggested in Manual steps. A stale save asks you to reload the file.

Open multiple cases from the explorer to work in tabs. Each tab keeps its edits, selection, mode and undo history. Reopening a clean tab checks the on-disk revision. The run panel shows the active keyword and step outcomes as the worker executes, then displays the full report. Press Ctrl+S to save or F5 to run the saved case. In Manual use Ctrl+Z / Ctrl+Y for undo and redo. With a step focused, use the arrow keys to select, Alt+Up / Alt+Down to move a keyword, or Delete to remove it.

`pnpm test:studio-session` verifies the editor-to-runner bridge in a real browser without opening Electron. `pnpm --filter @studio/studio test:desktop` exercises the visible desktop window on a workstation with Electron and its dependencies installed.

`pnpm test:recorder` records a synthetic interaction, picks its verification target using the Object Spy, saves its TypeScript and locator files, and replays the saved test in an actual browser. Desktop Recorder controls start a browser, pause capture, pick a verification field and save the recording. The window smoke test remains to be run with desktop dependencies installed.

## Author a test

Give a test case a default-exported function with a `WebUI` argument. Its second argument contains the profile's read-only `variables`. Pass credential variable names to `setEncryptedText`; it resolves the current environment value at runtime. Use object IDs relative to the Object Repository without the JSON extension.

Use `await web.callTestCase("Reusable/Verify Name.ts")` to reuse a test in the current browser. The file path is relative to **Test Cases**. Supply a second argument to override string, number, or boolean variables for that child and its descendants. Use a JSON object string for editable arguments in Manual view, or pass an object in TypeScript. Await each call before using the shared browser again. Nested reports show the path of the calling cases.

Save reusable project actions as default-exported TypeScript functions under **Keywords**. A file such as `Keywords/EnterDisplayName.ts` appears under **Project keywords** when opening the project. Add it from **Manual** or call `await web.callKeyword("EnterDisplayName", { displayName: "Studio QA" })` from **Script**. A keyword receives the active `web` and read-only variables, including the scoped inputs supplied for that call. Reports identify steps executed by a keyword. Reopen the project after adding or renaming a keyword file.

In **Manual**, use **Add local variable** to add a text, number or boolean constant. Select a keyword and use **Wrap step** to put it in a conditional, repeat it a fixed number of times, or add a `try/finally` block. Select the closing row of a block to add a step inside it. The editor also displays existing braced `if/else`, loops, and `try/catch/finally`. Use **Script** to change expressions or write more advanced code.

Profiles accept a step timeout `timeoutMs` and an overall deadline `runTimeoutMs`. The browser is closed at the deadline and a timed-out run reports failure. Trusted synchronous JavaScript that blocks the Node event loop cannot be interrupted by this in-process deadline.

Object definitions accept test IDs, labels, roles, CSS, and XPath. Upload fixture paths are relative to the test project and must point to files within it.

```powershell
pnpm studio run --demo --profile healthy --browser chrome
pnpm studio run --demo --profile broken --browser chrome
```

## تشغيل مجموعة اختبارات من الواجهة

1. افتح المشروع واحفظ التعديلات المفتوحة. اختار **Test suites** ثم **New suite**. سمّي المجموعة واختار الحالات بالترتيب. استخدم الأسهم لتغيير الترتيب. حدّد عدد المحاولات الإضافية من 0 إلى 5 وأضف الوسوم اللي محتاجها.
2. لتكرار نفس الاختبار ببيانات مختلفة، اختار **Test input** من **Value source** في خطوة إدخال النص وخطوة التحقق. اكتب نفس اسم المدخل في الخطوتين، مثلاً `displayName`. احفظ الحالة. في نموذج المجموعة اختار ملف البيانات من **Data Files** واربط المدخل بعمود مثل `name`. كل صف يتنفّذ لوحده. مع Excel اختار اسم الورقة أو اتركه فارغًا لاستخدام أول ورقة ظاهرة. مع SQLite اختار ملف إعدادات الاستعلام من مجموعة **SQLite query (read-only)**.
3. اضغط **Save suite** ثم حدّد البيئة والمتصفح وعدد الاختبارات المتزامنة من 1 إلى 8 واضغط **Run suite**. للتجربة على نموذج Windows اختار **Windows settings**. البيئة `healthy` تنجح فيها الحالات الثلاث. البيئة `broken` تكشف إن الاسم رجع إلى `Original` بدل `Team QA`.
4. جرّب **New collection** لتشغيل مجموعة على أكثر من بيئة أو متصفح. كل هدف يحتفظ بإعداداته. ملفات المجموعات محفوظة في **Test Suites** و**Test Suite Collections** بصيغة JSON ويقدر الفريق يستخدمها من سطر الأوامر.
5. راجع النتيجة وعدد المحاولات والقيمة المطلوبة والفعلية. الواجهة بتعرض لحد 100 صف مع أولوية للمشاكل. التقارير الكاملة موجودة في **Reports** بصيغ HTML وJSON وJUnit. لو تعذّر حفظ التقرير، الواجهة بتنبهك وتعرض نتيجة التنفيذ.

معاينات ثابتة من مكوّنات الواجهة وملف التنسيق، وتجربة التفاعل داخل Electron لسه مطلوبة. [المحرر](docs/ui-v17/Studio_Manual.png) · [ربط البيانات](docs/ui-v17/Studio_Test_Data.png) · [نتائج المجموعة](docs/ui-v17/Studio_Results.png)

صور من صفحات التقارير الفعلية. [تفاصيل الفشل](docs/ui-v17/Studio_Report.png) · [سجل التشغيل](docs/ui-v17/Studio_History.png)

## Suites and reports

Suites are versioned JSON in **Test Suites**. Each entry names a relative TypeScript case and can bind variables to columns from CSV, JSON, Excel or a read-only SQLite query in **Data Files**. Retries retain all attempts. A pass after a failed attempt is reported as flaky and fails the CLI exit. Smoke excludes recordings that still lack a Manual verification.

### Excel workbooks

Put an `.xlsx` workbook in **Data Files**. Give every column a unique text heading in row 1. In the suite entry, use `"data": {"file":"profiles.xlsx","sheet":"Profiles","bindings":{"displayName":"Display name"}}`. Omitting `sheet` selects the first visible worksheet. The report identifies the source file, sheet and physical row even when blank rows appear between cases. JSON also records the workbook's SHA-256 and the TypeScript case revision.

The optional Excel reader runs locally with Python 3 and openpyxl. To provision it on Windows from the Studio repository:

```powershell
py -3 -m venv runs/excel-venv
$env:STUDIO_PYTHON = (Resolve-Path runs/excel-venv/Scripts/python.exe).Path
& $env:STUDIO_PYTHON -m pip install -r packages/runner/excel-requirements.txt
node packages/cli/cli.ts suite --demo --project fixtures/android/project.studio.json --suite "Excel profiles.json" --profile healthy --parallel 3
```

On macOS or Linux create the environment with `python3 -m venv runs/excel-venv` and set `STUDIO_PYTHON` to its `bin/python` executable. The sample contains ten rows, including a control with the original profile name. With `--profile broken`, nine assertions fail because the edited name is lost, and the control passes.

Numbers, booleans and text retain their types. Empty cells become empty strings, blank rows are skipped, and dates and times become ISO text. Use literal cell values and store long numeric identifiers as text. Errors and formulas produce a diagnostic with the cell address. The reader supports up to 10,000 data rows and 256 columns per sheet, 16 MiB per workbook and 6 MiB of selected sheet data. Run `npm run test:excel` for public CLI acceptance and run `test/test_excel_data.py` with the selected Python interpreter for cell conversion checks.

To bind data from a local SQLite file, set the suite entry's `data` field to `{"source":"sqlite","file":"profiles.query.json","bindings":{"displayName":"name"}}`. Place the database and query configuration under **Data Files**. For example, `profiles.query.json` can contain the following.

```json
{
  "database": "profiles.sqlite",
  "query": "SELECT name FROM fixture WHERE cohort = ? ORDER BY id",
  "parameters": ["QA"]
}
```

The reader opens the database in read-only mode and allows one SELECT. Give result columns unique names and return text or numbers. Use `ORDER BY` for stable row order. A source can return up to 10,000 rows within ten seconds.

```powershell
pnpm studio suite --suite "Profile Matrix.json" --tag smoke --parallel 2 --profile healthy --browser chrome --demo
pnpm studio collection --collection "Profile Comparison.json" --demo
```

Collections are JSON in **Test Suite Collections**. They select suite, profile and browser per target and set the maximum concurrent targets. The sample comparison deliberately fails overall and retains the successful target plus both attempts from the broken target.

Run `pnpm studio collection --demo --collection "Three Browser Acceptance.json"` to exercise ten independent CSV rows on each of Chrome, Firefox and WebKit. The run uses three concurrent browser targets, with retries disabled. The collection report lists all 30 row outcomes and retains the browser launch error for an unavailable target.

## Test listeners

List project listener files in `project.studio.json` using `"listeners": ["Setup.ts", "Cleanup.ts"]`. Save the files under **Test Listeners** and use any of the named exports `beforeTest`, `afterTest`, `beforeSuite`, or `afterSuite`.

```typescript
import type { TestListenerContext } from "../../packages/core/model.ts";

export async function beforeTest({ web }: TestListenerContext) {
  await web.openBrowser("/");
}
```

The path in this example assumes the listener's project folder sits directly under the Studio repository. Test hooks receive the active `web`, and suite hooks receive the suite name. All hooks receive run ID, profile, browser and `signal`. After hooks also receive the outcome as their second argument. Setup uses manifest order, and cleanup runs in reverse order for listeners already entered. Test hooks run once per attempt. Suite hooks run once per suite invocation, including each collection target. Hook callbacks should cooperate with cancellation via `signal`.

A failed setup prevents execution. A cleanup failure appears in reports and fails an otherwise passing run. Test-case assertions must come from the case itself. Assertions from listener steps are evidence about the listener. Suite listeners appear as separate entries in HTML and JUnit. Listener failures report the filename and phase.

## Run reports

Each CLI run, suite or collection publishes JSON, `report.html` and `junit.xml` together. Studio saves completed tests under **Reports/&lt;run ID&gt;** in the active project. **Show report in folder** reveals the HTML file. A failed report save is displayed alongside the playback result. In HTML, the summary counts executed cases and retries separately. A failed check links to its attempt and displays the expected and observed values when available.

`ci/azure-pipelines.example.yml` is a manual Azure example. Select **android-sample** for the Node-only fixture or **excel-profiles** for spreadsheet-driven playback. The Excel branch provisions its own Python environment. The browser branches install the workspace from a committed `pnpm-lock.yaml`. Select the healthy or broken profile to exercise pipeline pass/fail and artifact publication on a configured Azure agent.

Add `--evidence` to a CLI run, suite, or collection to keep a PNG and a Playwright trace for failed browser attempts. Open them from the attempt in `report.html`. Keep the entire output folder together so the links work. Use data approved for browser evidence, since traces contain browser actions and page data. Failed attempts that used `setEncryptedText` discard the capture and explain the omission in the report. The Azure fixture example enables evidence for its synthetic data.

Use `--video` to also request a WebM from the original browser page. It requires Playwright's FFmpeg binary and implies `--evidence`. The runner clears temporary recordings after each attempt and saves videos only for eligible failures. If video cannot start, the browser test still runs and keeps its screenshot and trace.

Use the Manual **Take screenshot** step or `await WebUI.takeScreenshot()` to capture a checkpoint on a passing or failing journey. The HTML report links the PNG to its step number. Studio stores requested screenshots under `Reports/evidence/<attempt-id>/` inside the project. The CLI uses its selected output directory. If any step in the attempt uses encrypted input or request credentials, the report records that the screenshots were withheld. Each attempt can stage up to 32 MiB of screenshots.

## Locator alternatives

Manual and Script support form checks for presence, absence, enabled, disabled, editable, noneditable and unchecked states. Use `getValue` to read an input. For example, verify that a Save button is disabled before entering required fields, then verify it is enabled. Presence checks include hidden elements. Absence checks also look for every registered fallback.

An object can declare reviewed `alternatives` in its JSON file. The runner prefers its primary locator and shares the step's time budget with the lookup. If the primary stays absent, a uniquely matching alternative can be used. Ambiguous locators, failed actions and incorrect assertion values remain failures.

When a fallback matches, the report shows the old and proposed primary locators. If two matching alternatives identify different elements, the step fails before the action. In Studio, select **Review locator change** on a passed step and choose **Apply to repository**. The previous primary becomes the first alternative. If someone edits the object after the run or during review, rerun the case to obtain a current proposal.

From the CLI, preview the same change with `pnpm studio review-locator --project <project.studio.json> --report <result.json> --step 3`. Add `--apply` to save. For a suite or collection, pass its JSON file and the `--run-id` shown in the attempt details. Stored reports without a repository revision can still be read.

```powershell
node packages/cli/cli.ts run --demo --profile restyled --test "fixtures/profile/Test Cases/Save Profile Across Layouts.ts" --browser chrome
```

`npm run test:stability` repeats six synthetic journeys ten times, including the restyled profile. Set `STUDIO_TEST_BROWSER` to choose an installed browser, or use the default Chromium.

## API and mixed tests

From the project root, the first command runs a REST and GraphQL test using only Node. The second runs both sample tests and uses Chrome to inspect a record created by the API. The `broken` profile changes the returned or displayed name. Both tests delete the record in a `finally` block and verify that reading it returns 404, including after an assertion fails.

```powershell
node packages/cli/cli.ts run --demo --test "fixtures/profile/Test Cases/API/Record Lifecycle.ts"
pnpm studio suite --demo --suite "API and Browser.json" --profile healthy --browser chrome
```

In Studio, open **API / Record Lifecycle** and expand **Add step → Web services**. Select a request by its ID, for example `records/create`. Files under **Request Objects** describe the request. Version 1 REST objects use a method, profile-relative path, optional headers and optional JSON body. GraphQL objects use a path, query and optional operation name and variables. **Script** supports computed arguments. The Manual editor supports literal arguments.

`{{name}}` resolves a profile, dataset or extracted variable. A whole placeholder in a JSON body preserves its scalar type. URL placeholders are percent-encoded. Optional inputs to `test.ws.sendRequest(id, inputs)` override the variables for that request. For bearer credentials use `"auth": { "type": "bearer", "env": "QA_TOKEN" }`. A header can read an environment value using `{ "env": "QA_HEADER_VALUE" }`. Each attempt has its own extracted variables and last response. Await each request before inspecting its result.

Use `verifyStatusCode`, `verifyHeader`, `verifyJsonValue` or `verifySchema` on the response. Use `extractValue("$.items[0].id", "recordId")` to name a scalar for a subsequent request. JSON paths support the root, named properties and zero-based array indexes. Files under **Response Schemas** support boolean schemas, type, properties, required, items, additionalProperties, enum and const. Unsupported schema keywords return an invalid-test result. Responses are limited to 4 MiB per request. Redirects are returned for inspection.

For a real HTTP run on a development machine, launch `node fixtures/profile/server.ts` in one terminal. In a copy of `fixtures/profile/` change the URLs in `Profiles/` to `http://127.0.0.1:4173/healthy` and `http://127.0.0.1:4173/broken`. Run the same CLI without `--demo`, selecting the copied manifest with `--project` and the copied TypeScript file with `--test`. Only pass trusted TypeScript files to the CLI because Node executes their code.

| Exit | Meaning |
|---|---|
| 0 | Pass |
| 1 | Test failed |
| 2 | Invalid project, flags or test |
| 3 | Browser or environment blocked the run |
| 4 | No tests selected. JSON and HTML describe the empty suite, unmatched tags or excluded drafts. JUnit records a discovery error. |
| 130 | Cancelled |

Read STATE.md for verification evidence, pending acceptance and the next task.

## Android

**تجربة سريعة** — بعد فك الضغط افتح PowerShell داخل مجلد `automation-studio` وشغّل `npm run demo:android` باستخدام Node.js 24 أو أحدث. الأمر بيشغّل ثلاث رحلات على عيّنة Android محاكية، ثم يعيدها على نسخة فيها عيب حفظ متعمّد. افتح `report.html` بجوار كل ملف `suite.json` ظهر مساره في الشاشة. تقدر تجرّب الديمو ده من غير تنزيل حزم المشروع.

لتجربة رحلة Android واحدة بعد فك الضغط، افتح PowerShell داخل مجلد `automation-studio` وشغّل الأمر التالي باستخدام Node.js 24. هيفتح شاشة «عن التطبيق» في العينة المحاكية، ويتأكد إن الإصدار `1.0`، ويرجع ويتأكد إن زر «عن التطبيق» ظاهر. في آخر التشغيل هتلاقي مسار التقرير.

```powershell
node packages/cli/cli.ts run --demo --profile healthy --project fixtures/android/project.studio.json --test "fixtures/android/Test Cases/About and back.ts"
```

Open **Android sample**, choose **healthy**, then open **Android Spy & Recorder**. Select **about**, press **Tap**, select **version**, enter `1.0` and press **Verify text**. Name and save the test. Its steps open in Manual, and Script shows the same TypeScript file. Run it with the same profile. The bundled sample runs in memory. Reports label each simulated attempt.

The CLI runs all three example journeys and writes JSON, HTML and JUnit. The broken profile loses the edited name on reopening the Profile screen.

The Azure example also accepts `fixtureTest: android-sample`. It runs the same simulated suite for the selected profile and publishes its JUnit and HTML artifacts. A real-device run needs an agent with the configured Appium service and target.

```powershell
node packages/cli/cli.ts suite --project fixtures/android/project.studio.json --suite "Android Journeys.json" --profile healthy --demo
node packages/cli/cli.ts suite --project fixtures/android/project.studio.json --suite "Android Journeys.json" --profile broken --demo
```

For native acceptance the project includes a small Android app in `fixtures/android/native-app/`. It has separately buildable healthy and broken variants with the same package and activity. On an Android development workstation with JDK 17, Gradle 8.9 and Android SDK 35, build both using `gradle -p fixtures/android/native-app assembleHealthyDebug assembleBrokenDebug`. The APKs appear under `native-app/build/outputs/apk/`. These APKs have not been built or run on the current host.

On a designated emulator, install the healthy debug APK and start an Appium server with a compatible UiAutomator2 driver. Open the Android project using **Open project**, create a profile with the sample base URL, enable **Use Android device**, and enter the Appium URL, emulator UDID, package `test.studio.fixture` and activity `.MainActivity`. Allow time for device commands and session startup. Run the same suite with the new profile and omit `--demo`. Install the broken APK in its place to run the negative check. Repeat on the designated test phone. The adapter launches and terminates the selected app for each attempt and retains its application data. Run one attempt per physical device at a time, including across separate Studio or CLI processes.

Mobile objects use `accessibilityId` or `resourceId` in **Object repository**. Spy lists named elements from the configured application and records actions issued from the Spy dialog. It reuses matching objects and writes newly captured objects under the project. Password fields disable text capture. A recording without a verification is saved as a draft. The five native steps are tap, enter text, back, verify visible and verify text.
