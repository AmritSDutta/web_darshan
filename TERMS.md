# Terms of Service

**Effective:** December 8, 2026 · **Contact:** <https://github.com/AmritSDutta/webmcp_darshan/issues>

This file is the public copy of [`extension/terms.html`](extension/terms.html), which ships with the extension. Keep the two in step.

## In short

- WebMCP Darshan has no servers. The Maintainer receives nothing you type, read or run. See the [Privacy Policy](PRIVACY.md).
- Your prompts, page content and tool results go from your browser to the AI and web services that you choose, under your own accounts and keys.
- AI output can be wrong, and the Extension can run tools that change web pages. You use it at your own risk and you answer for everything you approve.
- **Sensitive sites.** Do not use WebMCP Darshan on sensitive sites, such as online banking, payment, brokerage or other financial sites, or sensitive government, federal or sovereign sites (for example tax, identity, health-record, defence or classified portals). Content from a page you use it on can be sent to the AI and web services you selected. On such sites, close the side panel or press Pause for the tab.
- The Software is proprietary. It is licensed for your personal use only, not sold, and may not be copied, redistributed or repackaged.
- By downloading, installing, loading unpacked, enabling or using it, you agree to these Terms. If you do not agree, do not use it, and remove it.

## 1. Definitions and acceptance

- **The Software** or **the Extension** means WebMCP Darshan: the Chrome extension, its source code, documentation, assets and the local playground, in any form (a store install, a GitHub Release, a source checkout, or an unpacked folder).
- **The Maintainer** means Amrit Shankar Dutta, who publishes the Software and is named in the `LICENSE` file.
- **You** means the person or organisation that installs or uses the Software.
- By downloading, installing, loading unpacked, enabling or using the Software, from any source, you agree to these Terms, to the [Privacy Policy](PRIVACY.md), and to the license in `LICENSE`. These Terms apply to every version of the Software, including older versions that remain available.
- The Software is not for children. You must be at least 18 years old, or the age of majority where you live if that is higher.
- If you use the Software for a business or other organisation, you confirm that you have authority to bind it, and these Terms bind it too.

## 2. Description

WebMCP Darshan is a client-side Chrome extension that inspects, tests and runs WebMCP (`document.modelContext`) tools exposed by web pages, reads pages, searches the web, looks up words, calculates, highlights page text, and talks to AI models you configure. It includes no hosting, no server infrastructure and no AI quota.

## 3. License and status

- The Software is proprietary. You get a limited, personal, revocable, non-transferable right to use it, as set out in `LICENSE`. It is licensed, not sold. You must not copy, modify, redistribute, repackage, host, resell, reverse engineer (where the law allows the restriction) or remove notices from it, and the unpacked build and the playground follow the same rules.
- Open-source packages bundled into the Extension keep their own licenses, listed in `THIRD_PARTY_NOTICES.md`.
- The Software was written with the help of AI coding tools, has had no independent security review and may contain errors and security flaws. The Maintainer gives no warranty that any part of it is original or free of third-party rights, and gives no indemnity, including for intellectual property claims.
- If these Terms and the license disagree about the license of the code, the license applies.

## 4. AI output

- Language and decision models (Google Gemini, OpenAI models, Jev, and any custom endpoint) are probabilistic. They can be wrong, incomplete, out of date, biased or unsafe, can hallucinate facts, code and parameters, can misread a page or a tool schema, and can propose tool calls that change or delete data.
- Model output is not legal, medical, financial or other professional advice. Check it before you rely on it.
- You are responsible for the rights in what you put in and in what comes out. AI output can resemble existing works.

## 5. Untrusted content and prompt injection

Web pages, tool names, tool descriptions, tool results and web search results come from sources the Maintainer does not control. They can try to steer the model into acting against you, into revealing data, or into calling tools. The Extension treats them as data, bounds how much of them it passes on, and asks for your approval before a tool that can change a page runs. This reduces the risk. It cannot remove it. Read each approval, and do not use the Extension on pages you do not trust.

## 6. Actions you approve

- **Your sole duty.** Before you click "Allow once" or "Always allow from this origin", inspect the tool name, the verified origin and the full argument payload. If you approve a call, turn off confirmation prompts, or choose "Always allow from this origin", you take the full risk and responsibility for every page change, transaction, form submission, message, deletion or other effect that follows.
- **Read-only tools.** A tool that a page marks read-only (and not consequential) runs without a prompt. That mark is the page's own claim and the Extension cannot verify it. You are responsible for every such run.
- **No high-risk use.** Do not use the Extension for high-risk or irreversible actions without checking them yourself first. It is not designed for uses where a failure could cause injury, death, or serious financial or legal harm, such as medical, legal, financial, safety-critical or emergency uses. You must not use it that way.
- The Maintainer has no liability for any action taken on any website or application through a model-initiated or user-initiated tool run.

## 7. Independent use

You act on your own behalf and at your own risk. Using the Software creates no agency, partnership, joint venture, employment, fiduciary or other relationship between you and the Maintainer. Nothing done through the Software is done by or for the Maintainer, and the Maintainer does not control, monitor or know of your actions. Do not state or suggest that the Maintainer approved, endorsed or took part in anything you do with the Software.

## 8. Your responsibilities

- **Keys and charges.** You bring your own API keys. You are solely responsible for every charge, token, quota, suspension or rate limit on your provider accounts, including those caused by loops, errors or another person using a key. Set spending limits with each provider, keep keys secret, and remove a key that you think is exposed.
- **Your device.** Keys are encrypted at rest with AES-GCM-256 using a non-extractable key in your browser, but that protection depends on your operating system and browser profile. Do not store keys on shared, public or untrusted devices.
- **Sensitive sites.** Do not use WebMCP Darshan on sensitive sites, such as online banking, payment, brokerage or other financial sites, or sensitive government, federal or sovereign sites (for example tax, identity, health-record, defence or classified portals). Content from a page you use it on can be sent to the AI and web services you selected. On such sites, close the side panel or press Pause for the tab. If you use it on such a site anyway, you do so entirely at your own risk.
- **Content and law.** You are responsible for the content you process, for having the right to process it, for following the terms of every website and service you use with the Software (including the Chrome Web Store, Google, OpenAI and your search providers), and for following the laws that apply to you. Do not use the Software to break a law, a site's terms or another person's rights, or to harm anyone.
- **Other people's personal data.** If you use the Software with personal data of other people, you decide why and how it is processed. You are solely responsible for every duty that applies to the person who decides that, including notice, consent, security and breach duties under the Digital Personal Data Protection Act, 2023 (India) and any other law that applies. The Maintainer does not process that data, is not your processor, and keeps no logs.

## 9. Third parties and open-source components

Model, search, decision, dictionary and calculator services, the websites you visit, and the tools they expose are third parties. The Maintainer does not control them and is not responsible for whether they are available, what they charge, what they say, or what they do with data they receive. The Software includes open-source components that are provided as they are. The Maintainer is not responsible for defects, vulnerabilities or breaches in those components, in your browser, operating system or device, in other extensions, in networks or cloud services, or in third-party APIs, or for their outages.

## 10. Modified and unofficial copies

The official sources of the Software are the repository at <https://github.com/AmritSDutta/webmcp_darshan>, including its Releases page, and the official Chrome Web Store listing, if there is one. A copy from anywhere else, and any modified or repackaged copy, is not the Maintainer's. The Maintainer is not responsible for it, for what it does, or for any claim made about it. Copying and repackaging the Software is not permitted by the license.

## 11. Trademarks and no affiliation

Google, Gemini, Chrome, OpenAI, Tavily, Firecrawl, TinyFish, TypeSafe, Jev, math.js, WebMCP, W3C and other product and service names belong to their owners. They are used only to say which services the Software can contact. The Maintainer is not affiliated with, endorsed by or sponsored by any of them.

## 12. No warranty

TO THE MAXIMUM EXTENT PERMITTED BY LAW, THE SOFTWARE IS PROVIDED "AS IS" AND "AS AVAILABLE", WITH ALL FAULTS. THE MAINTAINER GIVES NO WARRANTY OF ANY KIND, EXPRESS, IMPLIED OR STATUTORY, INCLUDING ANY WARRANTY OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, TITLE, ACCURACY, RELIABILITY, SECURITY, AVAILABILITY OR NON-INFRINGEMENT. THE MAINTAINER DOES NOT WARRANT THAT THE SOFTWARE WILL BE ERROR-FREE, UNINTERRUPTED, SECURE OR FREE OF HARMFUL COMPONENTS.

## 13. No support and experimental status

There is no support, no service level, no promise of updates and no guarantee of any feature. The Software is experimental. It relies on Chrome features, provider APIs and a draft standard (WebMCP) that can change or be withdrawn, and it can stop working at any time. The Maintainer may change, suspend or stop the Software at any time, without notice, including if a claim is made about it, and without liability.

## 14. Assumption of risk and limitation of liability

- You use the Software at your own risk.
- TO THE MAXIMUM EXTENT PERMITTED BY LAW, THE MAINTAINER IS NOT LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, CONSEQUENTIAL, PUNITIVE, EXEMPLARY OR OTHER LOSS OR DAMAGE, INCLUDING LOSS OF DATA, PROFIT, MONEY, BUSINESS, GOODWILL OR REPUTATION, CORRUPTION OF PAGE OR APPLICATION STATE, BUSINESS INTERRUPTION AND CHARGES MADE BY THIRD PARTIES, THAT ARISES FROM THE SOFTWARE, ITS OUTPUT, OR YOUR USE OF IT OR INABILITY TO USE IT, UNDER ANY LEGAL THEORY, EVEN IF THE MAINTAINER WAS TOLD IT COULD HAPPEN.
- WHERE THE LAW ALLOWS A LIMIT, THE MAINTAINER'S TOTAL LIABILITY FOR ALL CLAIMS RELATING TO THE SOFTWARE IS LIMITED TO THE LOWER OF THE AMOUNT YOU PAID FOR IT AND TEN UNITED STATES DOLLARS (USD 10). THE SOFTWARE IS FREE, SO THIS MAY BE ZERO.

## 15. Indemnity

You agree to defend, indemnify and hold harmless the Maintainer from any claim, loss, liability, fine, penalty, cost and expense (including reasonable legal fees) that arises from your use of the Software, the content or personal data you process, the tool calls you approve or run, your breach of these Terms or the license, or your breach of a law or of another person's rights, whether caused by you or by anyone acting through you. This is in addition to, and does not limit, the Maintainer's rights under sections 124 and 125 of the Indian Contract Act, 1872. The Maintainer may choose its own counsel and control the defence and settlement of a claim at your cost. You must tell the Maintainer promptly of any claim you learn of, cooperate, and not settle or admit anything that affects the Maintainer without its written consent.

## 16. Statutory rights

Nothing in these Terms removes a right, or limits a liability, that the law does not allow to be removed or limited.

## 17. Termination

These Terms and your right to use the Software end automatically if you breach them or the license. The Maintainer may also end them at any time. On termination, stop using the Software and remove it, and clear your stored keys.

## 18. Changes to these Terms

These Terms can change. The effective date above shows the current version. The current version is the one on the `main` branch at <https://github.com/AmritSDutta/webmcp_darshan/blob/main/TERMS.md>, and it applies to every version of the Software from its effective date. If you keep using the Software after a change, you accept the change.

## 19. Survival, governing law and general terms

- **Survival.** The disclaimers, limits of liability, indemnity, your responsibilities, the license restrictions and this section stay in force after you stop using or remove the Software.
- **Governing law and courts.** These Terms are governed by the laws of India. The courts at Kolkata, India have exclusive jurisdiction over any dispute about them or the Software, to the extent the law allows.
- **Severability and waiver.** If part of these Terms cannot be enforced, it is enforced to the extent possible and the rest still applies. Not enforcing a right is not a waiver of it.
- **Entire agreement.** These Terms, the Privacy Policy and the license in `LICENSE` are the whole agreement between you and the Maintainer about the Software.

## 20. Contact

Questions about these Terms or licensing requests: open an issue at <https://github.com/AmritSDutta/webmcp_darshan/issues>.
