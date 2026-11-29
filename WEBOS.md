# Help Desk on WebOS

This independent silo imports src/help-desk from HeyPuter/everything at 4942b165249ac1bec4109063cee242824877309e, with its MIT license, dependency lock and notices. Run npm ci, npm test -- --maxWorkers=2 --testTimeout=30000 and npm run build.

The .helpdesk file stores one desk's native tickets, internal notes, customers, changes of status, configuration, and attachment records and bytes. The browser runs the original local desk engine with an in-memory store owned by the current project. WebOS supplies the active identity and Files handles accepted revisions. The editor uses mountFramedJsonProject and projectAttachments from the WebOS viewer. Team invites, public help centers, sending and AI assistance belong to a separate service pass. CRM shares customer concepts and Wiki shares knowledge articles.

## Physical phone replay

1. Open Office → Help Desk and choose New ticket. Under Properties choose Search or add a customer, add a test customer, and return to Conversation. Enter a subject and internal note, attach a small test file and submit.
2. Open the ticket, add an internal note, and submit as Pending. Save as Review.helpdesk, close and reopen from My files in a fresh sign-in. Check the ticket, notes, attachment and status.
3. Add a second note, try Save as at an occupied path, then save the original and reopen. Verify both the newer note and the occupied file.
4. As Anon create a different ticket, save and reopen the temporary file. A fresh guest session should have neither the earlier guest file nor the account file.
