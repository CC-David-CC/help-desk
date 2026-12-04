# Help Desk on WebOS

This independent silo imports src/help-desk from HeyPuter/everything at 4942b165249ac1bec4109063cee242824877309e, with its MIT license, dependency lock and notices. Run npm ci, npm test -- --maxWorkers=2 --testTimeout=30000 and npm run build.

The .helpdesk file stores one desk's native tickets, internal notes, customers, changes of status, configuration, and attachment records and bytes. The browser runs the original local desk engine with an in-memory store owned by the current project. WebOS supplies the active identity. The shared Desktop project adapter uses the Files gateway for accepted desk revisions. The editor uses mountFramedJsonProject and projectAttachments from the WebOS viewer. Create queues under **Views** and internal macros under **Desk settings**. Under **Desk settings → Locations**, give each location an IANA time zone and then assign it on the ticket or by bulk edit. Use the **Location** condition for a saved queue. Reports and CSV use the selected location’s calendar. An all-location report uses the browser’s time zone and identifies it in the report. Archived locations stay on existing tickets and remain available for historical reporting. The report limits custom selections to the latest 366 days of the chosen range.

The PostgreSQL preview uses **Team projects** and the existing WebOS business membership and project grants. A grant shares the whole saved desk, including its internal notes and attachments. [Storage and grant behavior](server/POSTGRES.md)

External invitations, public help centers, sending and AI assistance belong to a separate service pass. CRM shares customer concepts and Wiki shares knowledge articles.

## Physical phone replay

1. Open Management → Client Services → Help Desk and choose New ticket. Under Properties choose Search or add a customer, add a test customer, and return to Conversation. Enter a subject and internal note, attach a small test file and submit.
2. Open the ticket, add an internal note, and submit as Pending. Save as Help Desk review, close and reopen from Help Desk in a fresh sign-in. Check the ticket, notes, attachment and status.
3. Keep a draft open while a second session saves a newer revision. Try saving the older draft and recover it as a separate project. Download the accepted project and import it as a new draft.
4. As Anon create a different ticket, save and reopen the temporary file. A fresh guest session should have neither the earlier guest file nor the account file.

5. In **Desk settings → Locations**, create Los Angeles with `America/Los_Angeles` and Tokyo with `Asia/Tokyo`. In two tickets, pick different locations under **Details** and submit. Under **Reports**, choose each location and check the named time zone and the tickets created. Save and reopen the project from Help Desk.
