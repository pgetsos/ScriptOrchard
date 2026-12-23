# Privacy policy

Updated 23 December 2026

Script Orchard is self-hosted writing software. Your workspace runs on a computer you or your workspace operator choose. Installing the software does not give the Script Orchard maintainer access to your workspace. The application has no built-in advertising, usage analytics or crash reporting to the maintainer.

## Where your work goes

| Location | Information and purpose |
| --- | --- |
| Workspace server | The server stores projects, manuscripts, revisions, images, voice recordings, collaboration records, AI conversations and queued work in SQLite. It also keeps account and permission data, security audit records, and for each session the name of the browser and system and when it was last used. AI requests are counted per person and day for 90 days. Writing days and sprints are stored per account. No page shows them to others, and you can delete them. A project’s daily total is visible to its writers. Your choice of writing or game tools is stored in SQLite for your account until you change it or the account is removed. Older backups can retain earlier choices. |
| Browser | A session cookie keeps you signed in. A second cookie remembers for 180 days that this browser has signed in to an account. Browser storage holds preferences, editor state and your last export choices. The installed web app caches application files. Encrypted offline drafts and their pictures require a separate opt-in and stay on that device until removed. |
| Desktop Bridge | The bridge connects the editor to your chosen server. It keeps settings, connection information, per-server job data, downloaded updates and the number of subscription prompts per day on your computer. Pairing over SSH also stores a local pairing secret. Godot sync writes project files to the folder you choose. |
| Operator logs and backups | Sign-in and diagnostic records can include account names, IP addresses, request paths, timestamps and errors. Backups can include your writing, sessions, authentication secrets and queued requests. The operator’s host and reverse proxy may keep additional logs. |

Workspace administrators and people with access to the host or backups can access stored information. Other writers can see material shared with them under workspace permissions. Anyone receiving an export may keep their own copy.

Reader links store the name a reader gives, their comments and when they last visited. Invitations store the email address you enter. The camera’s data, such as place and time, is removed from pictures you add to scenes.

Use HTTPS or SSH for remote access. Enabling unencrypted remote HTTP exposes credentials and content in transit.

## Standalone Desktop preview

The desktop app runs the workspace and local integrations on this computer's loopback interface. The editor runs in an embedded window. **Workspace → Show local files** opens the directory containing the workspace database, backups, integration settings and credentials. Use separate operating system accounts on a shared device.

Preview 1 stores its owner password in plain text. Preview 2 and later migrate it to operating system protection or a startup passphrase. An exported recovery key is plain text. Keep it separate from the workspace. Draft recovery files, manuscripts, media and database backups are not encrypted by the app. Desktop remembers the directories used for file dialogs and writes automatic backups to the location you select. Earlier copies remain in place when you change folders.

Starting with Preview 3, Desktop keeps your startup preference, up to eight recent project IDs, window position, size and maximized state in `desktop.json`. These settings persist until replaced or the file is removed. Unsaved recovery drafts remain in the local recovery folder until saved, recovered or discarded.

Desktop stores session cookies and editor data in its per-user profile. Removing the application can leave that profile on disk. To erase it, locate the profile before uninstalling, close the app and remove the profile only after saving any work you want to keep. Delete exported copies separately. Desktop prompts for microphone access. Optional online services still receive data when used as described below.

Beginning with Preview 4, local editor preferences include recent projects, cursor and scroll positions, shortcut choices, notification settings and wording you chose to ignore while proofreading. The general dictionary is stored with your account in the workspace, and the project dictionary is part of the project. Earlier versions kept personal dictionary words in the browser; they move to the general dictionary when you open the workspace. Proofreading sends dictionary words and Codex names to the workspace with the text being checked. Outside scenes, spelling uses the device’s dictionary where there is one. On Windows and Linux, Desktop downloads a dictionary only after you allow it under **Workspace → Spelling in other fields…**. It comes from Google’s servers, which receive your IP address and the language. Optional job notifications show a generic completion message without the manuscript or prompt.

Preview 5 keeps the chosen workspace location in the app profile. A local diagnostics report records platform and runtime versions and up to 20 recent failure times and categories. It is shared only if you export and send it. Encryption is optional for portable project exports. Encryption and decryption happen in the editor. Importing sends the decrypted contents to the workspace. Local SQLite snapshots and working files remain unencrypted by the app.

Desktop can export an encrypted workspace archive including credentials, project history, settings and the local worker queue. Desktop uses temporary local files during export and restoration. Restored data and the original workspace remain on disk. Linked project saves keep an earlier copy beside the original. Desktop stores up to eight recent project file paths and eight pinned project IDs. Hosted connections use a separate temporary browser session and send data to the server you enter. On supported installations a user-approved update or rollback downloads an installer from GitHub and records the previous version.

## Network connections

**Desktop preview.** Automatic update checks contact GitHub at startup and once a day while open. Disable them under Settings → Desktop. GitHub receives the IP address and release metadata request. Choosing a download also contacts GitHub’s asset service. The updater does not send writing or workspace data.

**Workspace and updates.** The editor connects to the configured workspace. Desktop Bridge also checks [GitHub](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement) for releases at startup and every 24 hours in tray and managed console modes. GitHub receives the requesting IP address, a bridge user agent and the requested release or file. The updater does not send manuscripts or prompts. If you enable GitHub CLI access for a private repository, a retry can use that signed-in account. Automatic installation is off by default. Turning it off leaves update checks enabled. To avoid the managed updater, use the web editor directly or the [foreground bridge](packaging/BRIDGE.md#tray-and-updates) with connection arguments.

**Optional AI.** Depending on the workspace settings, the software can check model availability and the sign-in status of installed provider tools. A request may send instructions, selected text, the project title, reference entries and chat history to a configured service. Even a context scope of **None** may include the title, always-included entries and history. Review the [prompt preview](GUIDE.md#ai-and-subscriptions) before submitting private work. Queued and automated tasks can run after the editor closes.

- Search embeddings, summaries and other automatic tasks can send text to the configured [Ollama](https://ollama.com/privacy) endpoint. The default endpoint is local. A remote endpoint or cloud model can send content off-device.
- The workspace owner can configure an OpenAI-compatible endpoint. The server sends requests to that provider and uses its API key if configured. Check the actual operator’s policy, even if the API format is familiar.
- Subscription tools use the signed-in computer’s CLI. [OpenAI](https://openai.com/policies/privacy-policy/) and [Anthropic](https://www.anthropic.com/legal/privacy) process requests according to their respective services and account settings. Credentials stay with the CLI. Pairing allows the trusted server to submit work through that computer.

**Reading aloud and synonyms.** Synonyms are looked up on your own server. Reading aloud uses the voices of your browser or system. Voices marked as online send the text they read to their provider and are used only if you choose one.

**Connections the owner can turn on.** All of these are off at first.

- **Off-site backups** send the whole workspace, encrypted, to the chosen storage. Its operator sees the size, time and names of the files.
- **Webhooks** send project, chapter and scene titles, word counts and the account name of whoever comments. They never send the text of scenes or comments.
- **Access tokens** let a program read, change or export one project.
- **Release checks** contact GitHub once a day, which receives the server’s IP address.
- **Invitations by email** go through the mail server the operator sets up and contain no trackers.
- **Metrics** can be read by a monitor with a token and hold no titles, names or ids.

**Downloads and support.** [GitHub](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement) and [Docker Hub](https://www.docker.com/legal/privacy/) handle downloads from their services. Public issues and attachments can be read by others. Share only redacted diagnostics and invented sample text. The application does not send workspace data to SignPath for code signing.

## Retention and removal

The operator controls storage and backups. Daily server backups are enabled by default, keeping the latest 14 daily copies. Automatic revisions thin out over time, while named snapshots and certain import and restore revisions persist. Images and recordings that nothing uses are removed after 30 days. Reader links are deleted 90 days after they end, and invitations 30 days after they were used, withdrawn or expired. Log entries about saves are kept for 90 days and those about accounts for at least a year, unless the operator changes this. Deleted material can remain in backups, offline copies, exports or provider records. See [storage and backup settings](OPERATIONS.md#storage-and-access).

On a shared device, sync pending edits, choose **Remove offline copy**, sign out and clear site data for each workspace address. Remove downloaded files separately. Uninstalling Desktop Bridge can leave settings and job data behind. [Bridge setup](packaging/BRIDGE.md) explains where to find them. Disconnect paired computers and revoke provider credentials separately if necessary.

For access, corrections, deletion or a hosting-specific retention policy, contact the person operating your workspace. Contact external providers directly about their records. For a privacy issue in the software, [contact the maintainer privately](SECURITY.md#report-privately). Never include a real manuscript, password, API key or database in a public report.
