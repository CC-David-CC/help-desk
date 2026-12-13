# Help Desk on WebOS

## Create and find a ticket

On ksu.codes, sign in with Help Desk access. Open **Management → Client Services → Help Desk** and choose **New ticket**. Enter a short subject and an internal note. Choose the requester under **Details**. You can search for a customer by name or email. Select **Conversation** to return to the subject and note.

If you submit with a missing field, the editor displays that section and focuses the field. Entering **N** outside an input opens the note editor. Other fields keep their values. Submit the ticket, then use **Save** in the WebOS toolbar to store the desk. To check a saved note, reopen the project and search for the ticket subject.

**Keep a draft open until you submit it.** The subject and note of an unsubmitted ticket can exist only in the current tab. The project’s unsaved changes indicator does not cover all draft text. Do not put private details in a shared practice desk.

## Browser checks on December 13, 2026

| Chromium 141 renderer | Viewports in CSS pixels | Isolated project result |
| --- | --- | --- |
| Intel UHD Graphics 620 | 390 × 844 and 1366 × 810 | Passed |
| SwiftShader software rendering | 390 × 844, 820 × 1040 and 1366 × 810 | Passed |

The rehearsal checked missing fields, cancelling customer creation, entering an internal note, saving after a simulated failure, adding a second note, reopening and searching. It used synthetic records and the WebOS storage interface. A dedicated graphics card was unnecessary for these steps. Some buttons remain small, and the toolbar occupies multiple rows on phones. The narrow layouts used touch emulation. Physical keyboards on mobile, screen readers and live role changes still need checks.

The ticket screen calls the local desk API for submitted changes. These runs exercised the human controls. No agent command to submit tickets was verified. Run `npm test -- tests/ticket-screen.test.js` for the validation tests.

This independent silo imports src/help-desk from HeyPuter/everything at 4942b165249ac1bec4109063cee242824877309e, with its MIT license, dependency lock and notices. Run npm ci, npm test -- --maxWorkers=2 --testTimeout=30000 and npm run build.

The .helpdesk file stores one desk's native tickets, internal notes, customers, changes of status, configuration, and attachment records and bytes. The browser runs the original local desk engine with an in-memory store owned by the current project. WebOS supplies the active identity. The shared Desktop project adapter uses the Files gateway for accepted desk revisions. The editor uses mountFramedJsonProject and projectAttachments from the WebOS viewer. Create queues under **Views** and internal macros under **Desk settings**. Under **Desk settings → Locations**, give each location an IANA time zone and then assign it on the ticket or by bulk edit. Use the **Location** condition for a saved queue. Reports and CSV use the selected location’s calendar. An all-location report uses the browser’s time zone and identifies it in the report. Archived locations stay on existing tickets and remain available for historical reporting. The report limits custom selections to the latest 366 days of the chosen range.

The PostgreSQL preview uses **Team projects** and the existing WebOS business membership and project grants. A grant shares the whole saved desk, including its internal notes and attachments. [Storage and grant behavior](server/POSTGRES.md)

External invitations, public help centers, sending and AI assistance belong to a separate service pass. CRM shares customer concepts and Wiki shares knowledge articles.

## Physical phone replay

Use a disposable account with access. Earlier guest exercises apply only to builds that explicitly enable guest projects.

1. Open Management → Client Services → Help Desk and choose New ticket. Under **Details** choose Search or add a customer, add a test customer, and return to Conversation. Enter a subject and internal note, attach a small test file and submit.
2. Open the ticket, add an internal note, and submit as Pending. Save as Help Desk review, close and reopen from Help Desk in a fresh sign-in. Check the ticket, notes, attachment and status.
3. Keep a draft open while a second session saves a newer revision. Try saving the older draft and recover it as a separate project. Download the accepted project and import it as a new draft.
4. Return to the guest desktop and check that Help Desk is hidden. Sign back in to reopen the saved desk.

5. In **Desk settings → Locations**, create Los Angeles with `America/Los_Angeles` and Tokyo with `Asia/Tokyo`. In two tickets, pick different locations under **Details** and submit. Under **Reports**, choose each location and check the named time zone and the tickets created. Save and reopen the project from Help Desk.
