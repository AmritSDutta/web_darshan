# Web Darshan: User Manual

This guide explains how to use Web Darshan, step by step. You do not need any technical knowledge. For a quick reminder while you work, open the **Help** tab on the extension's settings page and search it.

## Contents

1. [What Web Darshan does](#1-what-webmcp-darshan-does)
2. [What you need](#2-what-you-need)
3. [Install the extension](#3-install-the-extension)
4. [First-time setup](#4-first-time-setup)
5. [A tour of the side panel](#5-a-tour-of-the-side-panel)
6. [Ask about a page](#6-ask-about-a-page)
7. [Approve or refuse changes to a page](#7-approve-or-refuse-changes-to-a-page)
8. [Run a page tool yourself](#8-run-a-page-tool-yourself)
9. [Highlight related text](#9-highlight-related-text)
10. [Optional extras: web search and a decision model](#10-optional-extras-web-search-and-a-decision-model)
11. [Stay safe](#11-stay-safe)
12. [Learn from your conversations](#12-learn-from-your-conversations)
13. [See and delete what is stored](#13-see-and-delete-what-is-stored)
14. [Make it yours: theme, persona and other settings](#14-make-it-yours-theme-persona-and-other-settings)
15. [Your privacy in plain words](#15-your-privacy-in-plain-words)
16. [When something goes wrong](#16-when-something-goes-wrong)
17. [Words used in this guide](#17-words-used-in-this-guide)
18. [Getting more help](#18-getting-more-help)

---

## 1. What Web Darshan does

Web Darshan adds an AI assistant to Google Chrome. It sits in a panel beside the web page you are reading. You can use it to:

- **Ask about the page.** For example, "Summarise this article" or "What does this term mean?" The assistant reads the page and answers.
- **Let the assistant work on the page for you.** Some websites offer ready-made actions, called *tools*, such as "add a note" or "search the catalogue". The assistant can use them, and it asks you first before anything on the page changes.
- **Highlight what matters.** Type a few words and the matching passages on the page are marked.
- **Turn your conversations into study maps.** After you chat about a subject, the extension can draw the main topics and how they connect. It then suggests what to learn next, in a sensible order, and writes study questions for you.

Everything you save stays on your computer. Only the questions you ask, and what the assistant needs to read, go to the AI service you choose.

## 2. What you need

- **Google Chrome**, a recent version.
- **An AI key.** The assistant's thinking is done by an AI service, such as Google Gemini or OpenAI. A *key* (also called an *API key*) is a long code that lets the extension use your account with that service. It works much like a password.
  - **Gemini:** sign in to Google AI Studio (aistudio.google.com) and create a key.
  - **OpenAI:** sign in to platform.openai.com and create a key.
  - Some services charge for use. Check the price on the provider's website.

Keep your key private, like a password. Do not share it or post it anywhere.

## 3. Install the extension

**From the Chrome Web Store (easiest):**

1. Open the extension's page in the Chrome Web Store.
2. Click **Add to Chrome**, then **Add extension**.

**From a folder someone gave you:**

1. Save the folder somewhere permanent, for example in Documents. If you move or rename it later, Chrome loses the extension and you have to add it again.
2. Type `chrome://extensions` in the address bar and press Enter.
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and choose the folder that contains a file named `manifest.json`.

Chrome may later warn you about "developer mode extensions". This is normal for extensions added this way.

**Pin it to the toolbar:** click the puzzle-piece icon in Chrome's toolbar, find Web Darshan, and click the pin. Its icon then stays visible.

## 4. First-time setup

1. Click the **Web Darshan** icon in the toolbar. The side panel opens next to the page.
2. Click the gear (**⚙**) at the top of the side panel. The settings page opens in a new tab.
3. On the **Settings** tab, stay on **Language model**.
4. Under **Active provider**, choose the service you have a key for (Gemini, OpenAI, or an OpenAI-compatible service).
5. Paste your key into **API key**. The eye button (**👁**) shows or hides what you typed.
6. Click **⚡ Test Connection**. A success message, with how long the reply took, means everything works. If you see an error, check that you pasted the whole key.
7. Click **Save**. Save works only after a successful test, and any change you make afterwards needs a new test.

You can now close the settings tab and go back to the side panel. To close the settings page later, click the gear again.

> A red **✕** next to a provider means it is not ready yet, usually because its key is missing.

## 5. A tour of the side panel

From top to bottom:

- **The header:**
  - **⏸ Pause** (or **▶ Resume**) stops or restarts the extension on this tab.
  - The **theme list** changes the colours.
  - The **gear (⚙)** opens the settings page.
  - A short line shows which AI service and model you are using. Hover over it to see all of it.
- **The tools section** lists the ready-made actions this page offers, if any. Many ordinary websites offer none. The assistant can still read them and answer questions.
- **The conversation:**
  - Your messages and the assistant's answers appear here.
  - Small cards in between show which tools the assistant used. Click one to see what happened.
- **The message box:** type here.
  - **Enter** sends your message. **Shift+Enter** starts a new line.
  - **Clear** starts a fresh conversation.
  - **Highlight** marks matching text on the page.
  - **Trace** copies details of the conversation that help someone fix a problem.

Under each answer, small labels show the AI model and how much text went to the AI (**↑**) and came back (**↓**). Some services pay for text by the amount, measured in *tokens*, so these labels help you keep an eye on use.

## 6. Ask about a page

1. Open the page you are interested in.
2. Open the side panel.
3. Type your question, for example:
   - "Summarise this page in five points."
   - "Explain the second section in simple words."
   - "What is the price of the blue model?"
4. Press **Enter** and wait for the answer.

Tips:

- Ask follow-up questions. The assistant remembers the conversation until you click **Clear**.
- To copy an answer, click **⧉** under it. It changes to **✓** when the answer is on your clipboard, ready to paste anywhere.
- You can switch to another AI provider in the middle of a chat. The new one can read the earlier part of the chat when you refer to it.
- The conversation belongs to the tab. If you switch to another tab, the side panel shows that tab's tools and starts fresh there.
- If you switch tabs while the assistant is working, it stops with a message. Go back and send the request again.

## 7. Approve or refuse changes to a page

When the assistant wants to use a tool that could change the page, it stops and asks you. The side panel shows what it wants to do and the details it will send. You choose:

- **Allow once:** do it this one time.
- **Always allow from this origin:** allow this website's tools without asking, until you switch tabs.
- **Deny:** do not do it. The assistant is told that you declined.

Tools that only *read* the page run without asking.

You can turn the question off in **Settings → Language model** by unticking **Ask before running tools that can change the page**. We recommend leaving it on.

## 8. Run a page tool yourself

If the page offers tools, you can run one without the assistant:

1. In the side panel's tools section, choose a tool from the **Tool** list.
2. Fill in or edit **Input Arguments**. A sample is filled in for you.
3. Click **Execute Tool**. The result appears below.

Running a tool yourself never asks for approval, because you are the one choosing it.

## 9. Highlight related text

1. Type a few words in the message box, for example "renewable energy costs".
2. Click **Highlight**. Matching sentences on the part of the page you can see are marked.

By default this works **without AI**. It runs on your computer and sends nothing. If you prefer the AI to choose the passages, open **Settings → Additional Settings → General → Highlight related content on the page** and pick **With the AI model**. In that mode, ask the assistant to highlight things in your message instead.

The page itself is not changed. The marks disappear when you reload it.

## 10. Optional extras: web search and a decision model

**Web search** lets the assistant look things up online.

1. Open **Settings → Web search**.
2. Tick **Enable web search tools**.
3. Choose a provider. **Tavily** works without a key, with a usage limit. Firecrawl and TinyFish need their own keys.
4. Click **⚡ Test Connection**, then **Save**. To turn web search off, untick it; the test then has nothing to check and Save opens.

Before the assistant opens a web address outside the page you are on, it asks you.

**A decision model** gives short, structured answers: yes or no, one choice from a list, or a score.

1. Open **Settings → Decision model**.
2. Choose a provider, click **⚡ Test Connection**, then **Save**. Choosing **None** needs no test.

Once set up, the decision model also checks the "unknown unknown" suggestions of your learning paths (see section 12). If you tick **Expose decision model to the LLM as builtin_decide**, the assistant can ask it questions during a chat.

## 11. Stay safe

- **Sensitive sites.** Do not use Web Darshan on banking, payment, investment or other financial sites. The same goes for sensitive government sites, such as tax, identity, health-record or defence portals. On such sites, click **⏸ Pause** or close the side panel. Anything the assistant reads can be sent to the AI service you chose.
- **Pause.** **⏸** stops the extension from reading or acting on that tab. A small notice on the page shows when the extension can see it. Click **▶** to resume.
- **Keep approvals on.** The approval question gives you the final say before anything on a page changes.
- **Your keys** are stored encrypted on your computer. Each key is sent only to the service it belongs to. Do not use the extension on a computer or Chrome profile that other people share.
- **AI can be wrong.** Check important answers yourself, and think before you approve a change.

## 12. Learn from your conversations

Web Darshan can turn a conversation into a **study map**. The map shows the topics you talked about, how they connect, and a suggested **learning path**: what you covered, what to learn first, and what to learn next.

### 12.1 Saved sessions

Every conversation in the side panel is saved on your computer as a **session**. A new session starts when you click **Clear**, switch tabs, or change the AI service. Saving can be turned off in **Settings → Additional Settings → Sessions & search → Saved conversations**.

### 12.2 Build the study map

1. Have a conversation of a few paragraphs about a subject in the side panel. Very short chats are too short to map.
2. Open the settings page (**⚙**) and go to the **Sessions** tab. Sessions from the website you are on are listed first.
3. Click a session. It stays highlighted while it is selected; click it again to deselect it. While a run or a delete is in progress, the selection cannot change.
4. If you like, tick **Learning path also reads the chat**. The learning path is then based on the whole conversation, not only on the topic list.
5. Click **Update**. The first time, the extension asks you to confirm that the conversation may be sent to your AI service.
6. Wait while it works, and keep the settings page open. Closing it stops the run.
   - **Cancel** stops the run.
   - If a step fails, **Retry** tries again.
   - Messages under the buttons explain what happened and how much text was used.

You can click **Update** again after you chat more. New topics are added, and nothing you already have is removed.

### 12.3 Read the graph

Open the **Graph** tab. It is greyed out until you pick a session on the Sessions tab. Once it is open, the small **Switch session…** box next to the session name lists your other sessions that already have a graph: type a few letters to narrow the list, then pick one. It is not available while an update, gist or delete is running.

- **View:**
  - **Ontology** shows all topics and how they relate, for example "is part of" or "causes".
  - **Learning path** shows what to study, in order.
- **Layout** changes how the topics are arranged.
- **Zoom** with **−** and **+**. **100%** resets the zoom, and **Expand** gives a larger view.
- **Hover over a line** to see what kind of link it is.
- **Click a topic** to see its **Details** on the right. The last line, **Importance**, is a score from 0 to 1; more important topics are drawn a little larger.
  - **Topics** lists every topic.
  - **Glossary** gives short definitions.
  - **Questions** holds your study questions.
- **Filters** hide or show kinds of topics and links.
- **Options** switch colours and keyboard shortcuts on or off.

**Colours and marks on the learning path:**

| Mark | Meaning |
| --- | --- |
| Covered | You discussed this in the conversation. |
| Missed prior | Something you should know *first*, because it was missing. |
| Cover next | A good next step after what you covered. |
| Unknown unknown (**?**, dashed outline) | A blind spot: something you would probably not think to ask about but that matters. Details explains why. |
| Numbers 1, 2, 3 … | The suggested order. **1** is the place to start and the highest number is the last step. |

### 12.4 Study questions

1. On the Graph tab, click **Suggest questions**. You do not pick topics: the extension chooses the ones that matter most in the graph (the best connected, and the ones that link other topics together), up to 8.
2. Open the **Questions** panel. The most important topics come first. Each question comes with a hint. If web search is set up, reading links are added for some topics.

For an "unknown unknown" topic, you get a short question that helps you check whether it really is a gap for you.

### 12.5 See how your sessions relate

The **Session view** tab shows all your sessions as circles. Lines join sessions about similar subjects.

- Solid circles are saved sessions, and dashed circles are archived ones.
- A bigger circle has more topics.
- Move **Link threshold** to show more or fewer lines.
- Sessions about similar things share a colour and a letter (A, B, …); the legend under the graph lists these groups. They are updated after each **Update**. Click **Re-evaluate clusters** to group every session again from scratch, which can change the groups and colours.
- When you ask the assistant about earlier sessions, it looks first at the sessions in the same group.
- Click a circle to see its details, then **Open session** to view its map. **← All sessions** goes back.

### 12.6 The archive of deleted sessions

**Rename a session.** Select it on the Sessions tab, type a new name of up to 15 characters in the box at the top right of its panel, and press the pencil button (or Enter). The name stays even when you chat more in that session.

**Gist of a session.** Select a session on the Sessions tab and press **Gist**. The first time, you confirm that the conversation may be sent to your AI service. It writes a short summary of about 100 words and keeps it with the session. After that, **Gist** is greyed out, and the **download arrow** saves the summary as a small text (Markdown) file while the **clipboard** button copies it. They stay greyed out until a gist exists. The gist is deleted with the session.

When you delete a session that has a study map (**Delete session** on the Sessions tab), its map is kept in the **Archive** tab on your computer. The conversation itself is not kept.

- **Download** saves the whole archive as one file, as a backup.
- **Choose file…** brings a backup back. It is checked first, and then added completely or not at all.
- **Delete archive** removes the archive for good.
- **Settings → Additional Settings → Archive → Keep archived sessions for (days):** when you click **Clear saved conversations**, archived sessions older than this are removed. Nothing else removes them, except **Delete archive**.

### 12.7 Use your study maps in the chat

In **Settings → Additional Settings → Sessions & search**, tick **Add the session ontology to the chat's instructions**. When the current conversation has a study map, the assistant then knows it and can look things up in it. With **Session search** settings, it can also find earlier sessions about similar subjects.

## 13. See and delete what is stored

The **Memory** tab shows how much the extension stores on your computer, by kind and in total. A size marked "estimate" is the browser's best guess.

**To erase everything:**

1. Optionally tick **Also delete the archive of deleted sessions (OPFS)**, if the archive should go too.
2. Tick **I understand that this deletes all conversations and memory**.
3. Click **Delete all conversations and memory**.

This deletes all saved conversations, study maps, study questions and the list of recent tabs. It also clears the chat in an open side panel. Your keys and settings are kept. **This cannot be undone.**

**Gentler options:**

- **Clear saved conversations** (Settings → Additional Settings → Sessions & search) removes saved conversations. Their study maps move to the archive first.
- Untick **Save conversations on this device** to stop saving from now on.

## 14. Make it yours: theme, persona and other settings

- **Theme:** pick one from the list at the top of the side panel. The settings page follows it.
- **Persona** (Settings → Additional Settings → General) tells the assistant who it is writing for:
  - **Technologist** (the default) for people comfortable with technical detail;
  - **General** for everyday readers;
  - **Student** for learners.
- **Suggest a user prompt from discovered tools** (Gemini only) offers a ready-made question based on the page's tools.
- **Include tools from other origins** (in the side panel) also lists tools from other websites embedded in the page. Leave it off unless you need it.

Click **⚡ Test Connection**, then **Save**, after changing settings on the Language model, Web search or Decision model tab. Save opens only after a successful test.

## 15. Your privacy in plain words

- **Sent to your AI service:** your questions, the conversation, what the assistant reads from the page, and the page's tool descriptions. For a study map, the conversation (or its topic list) is sent too.
- **Sent to your web search service** (only if you turned it on): the search words.
- **Sent to your decision model** (only if you set one up): its short questions. For study maps, these contain topic names and one sentence, never the conversation.
- **Kept only on your computer:** saved conversations, study maps, the archive, your settings and your keys (encrypted).
- The extension does not read your browsing history.

The **Privacy Policy** and **Terms of Service** links at the bottom of the settings page have the full details.

## 16. When something goes wrong

| What you see | What to do |
| --- | --- |
| No tools listed in the side panel | Many pages offer no tools; you can still ask questions. Otherwise refresh the page and reopen the side panel. |
| A red ✕ next to a provider | Add its key in Settings, click **⚡ Test Connection**, then **Save**. |
| Save is greyed out | Click **⚡ Test Connection** first. Save opens after a successful test and closes again when you change something. |
| Test Connection shows an error | Check that the whole key was pasted, that your account with the provider is active, and that you are online. |
| "The tool list belongs to another tab" | You switched tabs while the assistant worked. Send the request again. |
| The assistant does not answer or seems stuck | Check your internet connection, then click **Clear** and try again. |
| The Graph tab is greyed out | Pick a session on the **Sessions** tab first. |
| Update says the session is too short | Chat a bit more about the subject, then try again. |
| Update stopped | Keep the settings page open during a run. Click **Retry**. |
| A banner says the scripts were not rebuilt | The person who installed the extension needs to rebuild and reload it. |
| Nothing happens on a site | The tab may be paused. Click **▶** in the side panel header. |

If a problem stays, click **Trace** in the side panel. It copies technical details of the conversation that help someone find the cause. The copy can include your messages and what the assistant read, so look through it before you share it.

## 17. Words used in this guide

| Word | Meaning |
| --- | --- |
| **Side panel** | The panel beside the web page where you chat with the assistant. |
| **Settings page** | The page that opens from the gear (⚙). It holds Settings, Sessions, Graph, Session view, Archive, Memory and Help. |
| **AI service / provider** | The company whose AI does the thinking, such as Google Gemini or OpenAI. |
| **API key** | A private code that lets the extension use your account with an AI service. |
| **Tool** | A ready-made action a website offers, such as "add a note". |
| **Session** | One saved conversation. |
| **Ontology** | The map of topics in a session and how they relate. |
| **Learning path** | The suggested order of topics to study. |
| **Unknown unknown** | A blind spot: an important topic you probably would not think to ask about. |
| **Tokens** | The units AI services use to measure text, and often to charge for it. |
| **Origin** | The website a page or tool comes from, such as `https://example.com`. |

## 18. Getting more help

- Open the **Help** tab on the settings page and type a word in the search box, such as "key", "pause" or "graph".
- Ask questions or report problems at <https://github.com/AmritSDutta/webmcp_darshan/issues>.
