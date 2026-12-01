# Help Desk for WebOS

Open **Office → Help Desk** to record support tickets, internal notes and attachments. Track customers, ticket status and reports in the browser.

Save a desk in **My files** and reopen it through Files. The PostgreSQL-backed WebOS preview stores signed-in records and generates an editable `.helpdesk` document on open or download. Attachments retain their original bytes. Anon files are temporary within the guest session.

With Node 24.22.3, run `npm ci`, `npm test -- --maxWorkers=2`, and `npm run build`. The editor and its local ticket engine run in JavaScript. [Integration and physical phone replay](WEBOS.md)

[Original HeyPuter source revision](https://github.com/HeyPuter/everything/tree/4942b165249ac1bec4109063cee242824877309e/src/help-desk) · [MIT license](LICENSE) · [Third-party notices](public/legal)
