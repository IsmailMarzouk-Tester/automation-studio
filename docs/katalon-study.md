# Katalon study

Stage 0. Source: public product documentation and test project conventions. This repository implements its own work.

| Documented workflow | Claude plan requirement |
|---|---|
| Manual and Script views share the same test | TypeScript test source; supported statements can be edited as steps and other code remains a code block |
| Test cases refer to objects by name | Shared Object Repository with stable paths and locator details |
| Execution profiles and global variables select an environment | Profiles as project files and credentials by reference |
| Recorder captures user actions and adds verification steps separately | Record, inspect, add a check, and replay against a known fixture |
| An alternative locator can suggest a repair | Preserve the original result and show the proposal for review |

Reference: [Script view](https://docs.katalon.com/katalon-studio/create-test-cases/generate-test-steps-in-katalon-studio-script-view) · [Sample projects](https://docs.katalon.com/katalon-studio/get-started/sample-projects/sample-projects-overview).

Open observation: three hands-on Katalon recordings on a designated PVMS QA server and the Playwright codegen spike on the same journey. Neither has been performed from this environment. The local fixture demonstrates the critical persistence assertion, independently of those acceptance runs.
