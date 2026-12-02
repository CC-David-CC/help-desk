# Help Desk PostgreSQL storage

The WebOS Files gateway uses the Help Desk codec for account catalog projects and named `.helpdesk` entries. An authenticated save validates the project and commits its changed facts with its accepted revision. Open and download generate the editable document. Uploaded attachment bytes live in the shared content store under the server-computed SHA-256.

## Independent facts and dependencies

- The Files owner and item identify one desk. Its accepted revision determines which desk identifier and portable project identifier apply. Native record identifiers are scoped by that Files item.
- Within a record, a path identifies one fact at an accepted revision. Object and array marker rows keep the container shape. Each scalar and array position has its own row. Ticket fields, ordered events, attachments and record display order remain independently addressable.
- A ticket requester, current organization and event parent refer to a record in the same edition and project. Each event attachment position refers to its file metadata. The original attachment path identifies the digest of its bytes. A requester and a ticket can have different current organizations.
- The wire format carries requester and solved lookup entries for the local engine. The stored record order keeps their positions. The codec validates their keys against the forward record relationships and generates their values from those facts. Email and domain lookup records retain the upstream wire representation.
- Each independent fact, link and path has an accepted revision interval. Updating one scalar keeps the other facts and their revision intervals. The generated edition has its own accepted digest. A regular save stores no serialized administrative project.

Files enforces current account identity and business membership at each command. The Files runtime has no direct access to the Help Desk relations. A manager can share the entire saved desk through existing project grants. A read grant permits taking a private copy. An edit grant permits submitting a copy against its accepted source revision. Concurrent changes leave the newer revision and the separate draft available. The timeline labels saved names from outside the current editor's local member list as recorded names. The Files revision separately identifies the authenticated account that submitted the edition.

Account retirement retains exact desk editions pinned by existing Team or Exchange receipts and shared editions eligible for Team recovery. Recovery checks current membership and the original grant. The retirement worker removes other editions, private records and attachment references. Files reclaims the original bytes when the last reference to their digest is removed. A privately solved ticket follows the lifetime of its desk.

Public ticket submission, customer notification and external claim delivery are separate from the local team workflow.
